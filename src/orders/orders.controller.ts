import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { OrdersService } from './orders.service';
import { CreateOrderDto } from './dto/create-order.dto';
import { StartOrderDto } from './dto/start-order.dto';
import { FinishOrderDto } from './dto/finish-order.dto';

@Controller('orders')
export class OrdersController {
  constructor(private readonly ordersService: OrdersService) {}

  @Post()
  async create(@Body() dto: CreateOrderDto) {
    const order = await this.ordersService.create(dto);
    return {
      id: order.id,
      status: order.status,
      createdById: order.createdById,
      createdAt: order.createdAt,
    };
  }

  @Get()
  async findAll() {
    return this.ordersService.findAll();
  }

  @Get(':id')
  async findOne(@Param('id') id: string) {
    return this.ordersService.findOne(id);
  }

  @Post(':id/start')
  @HttpCode(HttpStatus.OK)
  async startWork(@Param('id') id: string, @Body() dto: StartOrderDto) {
    const { order, segment } = await this.ordersService.startWork(id, dto);
    return {
      id: order.id,
      status: order.status,
      currentRiderId: order.currentRiderId,
      segmentId: segment.id,
      sequenceNumber: segment.sequenceNumber,
    };
  }

  @Post(':id/finish')
  @HttpCode(HttpStatus.OK)
  async finishWork(@Param('id') id: string, @Body() dto: FinishOrderDto) {
    const { order, segment } = await this.ordersService.finishWork(id, dto);
    return {
      id: order.id,
      status: order.status,
      segmentId: segment.id,
      finishedAt: segment.finishedAt,
    };
  }
}
