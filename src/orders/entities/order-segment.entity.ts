import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { Order } from './order.entity';
import { User } from '../../users/entities/user.entity';

@Entity('order_segments')
export class OrderSegment {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  orderId: string;

  @ManyToOne(() => Order, (order) => order.segments)
  @JoinColumn({ name: 'orderId' })
  order: Order;

  @Column()
  riderId: string;

  @ManyToOne(() => User)
  @JoinColumn({ name: 'riderId' })
  rider: User;

  @Column()
  sequenceNumber: number;

  @CreateDateColumn()
  startedAt: Date;

  @Column({ type: 'timestamp', nullable: true })
  finishedAt: Date | null;
}
