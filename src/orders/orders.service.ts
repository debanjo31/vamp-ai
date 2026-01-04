import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource } from 'typeorm';
import { Order } from './entities/order.entity';
import { OrderSegment } from './entities/order-segment.entity';
import { OrderStatus } from './enums/order-status.enum';
import { CreateOrderDto } from './dto/create-order.dto';
import { StartOrderDto } from './dto/start-order.dto';
import { FinishOrderDto } from './dto/finish-order.dto';
import { User } from '../users/entities/user.entity';
import { UserType } from '../users/enums/user-type.enum';

@Injectable()
export class OrdersService {
  constructor(
    @InjectRepository(Order)
    private readonly orderRepository: Repository<Order>,
    @InjectRepository(OrderSegment)
    private readonly segmentRepository: Repository<OrderSegment>,
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    private readonly dataSource: DataSource,
  ) {}

  async create(dto: CreateOrderDto): Promise<Order> {
    const user = await this.userRepository.findOne({
      where: { id: dto.userId },
    });

    if (!user) {
      throw new NotFoundException(`User ${dto.userId} not found`);
    }

    if (user.userType !== UserType.USER) {
      throw new ForbiddenException('Only users can create orders. Riders cannot create orders.');
    }

    const order = this.orderRepository.create({
      status: OrderStatus.PENDING,
      createdById: dto.userId,
    });
    return this.orderRepository.save(order);
  }

  async findOne(id: string): Promise<Order> {
    const order = await this.orderRepository.findOne({
      where: { id },
      relations: ['segments'],
      order: { segments: { sequenceNumber: 'ASC' } },
    });

    if (!order) {
      throw new NotFoundException(`Order ${id} not found`);
    }

    return order;
  }

  async findAll(): Promise<Order[]> {
    return this.orderRepository.find({
      relations: ['segments'],
      order: { createdAt: 'DESC' },
    });
  }

  async startWork(id: string, dto: StartOrderDto): Promise<{ order: Order; segment: OrderSegment }> {
    const { riderId } = dto;

    // Validate rider exists and is a RIDER type
    const rider = await this.userRepository.findOne({ where: { id: riderId } });
    if (!rider) {
      throw new NotFoundException(`Rider ${riderId} not found`);
    }
    if (rider.userType !== UserType.RIDER) {
      throw new ForbiddenException('Only riders can start work on orders. Users cannot pick up orders.');
    }

    return this.dataSource.transaction(async (manager) => {
      // Lock the row for update to prevent race conditions
      const order = await manager.findOne(Order, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });

      if (!order) {
        throw new NotFoundException(`Order ${id} not found`);
      }

      // Idempotency: if same rider already working, return success
      if (order.status === OrderStatus.IN_PROGRESS && order.currentRiderId === riderId) {
        const existingSegment = await manager.findOne(OrderSegment, {
          where: { orderId: id, riderId, finishedAt: null as any },
          order: { sequenceNumber: 'DESC' },
        });

        if (existingSegment) {
          return { order, segment: existingSegment };
        }
      }

      // Check if order is available
      if (order.status === OrderStatus.IN_PROGRESS) {
        throw new ConflictException(
          `Order ${id} is already being handled by rider ${order.currentRiderId}`,
        );
      }

      if (order.status === OrderStatus.COMPLETED) {
        throw new ConflictException(`Order ${id} has already been completed`);
      }

      // Get next sequence number
      const lastSegment = await manager.findOne(OrderSegment, {
        where: { orderId: id },
        order: { sequenceNumber: 'DESC' },
      });
      const sequenceNumber = lastSegment ? lastSegment.sequenceNumber + 1 : 1;

      // Update order status
      order.status = OrderStatus.IN_PROGRESS;
      order.currentRiderId = riderId;
      await manager.save(Order, order);

      // Create segment record
      const segment = manager.create(OrderSegment, {
        orderId: id,
        riderId,
        sequenceNumber,
      });
      await manager.save(OrderSegment, segment);

      return { order, segment };
    });
  }

  async finishWork(id: string, dto: FinishOrderDto): Promise<{ order: Order; segment: OrderSegment }> {
    const { riderId, complete = false } = dto;

    // Validate rider exists and is a RIDER type
    const rider = await this.userRepository.findOne({ where: { id: riderId } });
    if (!rider) {
      throw new NotFoundException(`Rider ${riderId} not found`);
    }
    if (rider.userType !== UserType.RIDER) {
      throw new ForbiddenException('Only riders can finish work on orders.');
    }

    return this.dataSource.transaction(async (manager) => {
      // Lock the row for update
      const order = await manager.findOne(Order, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });

      if (!order) {
        throw new NotFoundException(`Order ${id} not found`);
      }

      // Find the active segment for this rider
      const activeSegment = await manager.findOne(OrderSegment, {
        where: { orderId: id, riderId, finishedAt: null as any },
        order: { sequenceNumber: 'DESC' },
      });

      // Idempotency: check if rider already finished their segment
      if (!activeSegment) {
        const lastFinishedSegment = await manager.findOne(OrderSegment, {
          where: { orderId: id, riderId },
          order: { sequenceNumber: 'DESC' },
        });

        if (lastFinishedSegment && lastFinishedSegment.finishedAt) {
          // Already finished - idempotent success
          const currentOrder = await manager.findOne(Order, { where: { id } });
          return { order: currentOrder!, segment: lastFinishedSegment };
        }

        throw new BadRequestException(
          `Rider ${riderId} has not started work on order ${id}`,
        );
      }

      // Verify the current rider matches
      if (order.currentRiderId !== riderId) {
        throw new ConflictException(
          `Order ${id} is being handled by a different rider`,
        );
      }

      if (order.status !== OrderStatus.IN_PROGRESS) {
        throw new BadRequestException(
          `Order ${id} is not currently in progress`,
        );
      }

      // Update segment
      activeSegment.finishedAt = new Date();
      await manager.save(OrderSegment, activeSegment);

      // Update order status
      if (complete) {
        order.status = OrderStatus.COMPLETED;
        order.currentRiderId = null;
      } else {
        // Handoff - ready for next rider
        order.status = OrderStatus.PENDING;
        order.currentRiderId = null;
      }
      await manager.save(Order, order);

      return { order, segment: activeSegment };
    });
  }
}
