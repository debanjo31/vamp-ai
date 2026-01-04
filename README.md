# Delivery Handoff Service

Backend service for managing long-distance deliveries with multi-rider handoffs.

## Setup

```bash
# copy env file
cp .env.example .env

# start postgres
docker-compose up -d

# install deps and run
yarn install
yarn start:dev
```

The app runs on `http://localhost:3000`. Tables are auto-created on first run.

## API Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/users` | Create user or rider |
| POST | `/orders` | Create order (user only) |
| POST | `/orders/:id/start` | Rider picks up order |
| POST | `/orders/:id/finish` | Rider completes segment |

## Long-Distance Handoff

For deliveries spanning large distances, a single rider can't always complete the full journey. The system allows multiple riders to handle an order in sequence:

```
Origin ──[Rider A]──> Handoff Point ──[Rider B]──> Destination
```

**How it works:**

1. User creates an order → status becomes `PENDING`
2. Rider A calls `/start` → status becomes `IN_PROGRESS`, a segment record is created
3. Rider A calls `/finish` with `complete: false` → status goes back to `PENDING`
4. Rider B calls `/start` → new segment, status `IN_PROGRESS` again
5. Rider B calls `/finish` with `complete: true` → status `COMPLETED`

Each segment tracks which rider handled it, when they started, and when they finished. This gives full visibility into the delivery chain.

## Handling Concurrent Requests

The main race condition: two riders calling `/start` at the same time on the same order.

**Solution:** Pessimistic locking with `SELECT FOR UPDATE`

```typescript
const order = await manager.findOne(Order, {
  where: { id },
  lock: { mode: 'pessimistic_write' },
});
```

When Rider A's request acquires the lock, Rider B's request blocks until the transaction commits. By then, the order status is `IN_PROGRESS` and Rider B gets a 409 Conflict.

The version column adds a second layer - if somehow two transactions read the same state, the second `UPDATE` fails due to version mismatch.

## Duplicate Request Tolerance

Network issues can cause clients to retry. The same rider hitting `/start` twice shouldn't create duplicate segments.

**How we handle it:**

Before creating a new segment, we check if this rider already has an active (unfinished) segment on this order:

```typescript
if (order.status === OrderStatus.IN_PROGRESS && order.currentRiderId === riderId) {
  const existingSegment = await manager.findOne(OrderSegment, {
    where: { orderId: id, riderId, finishedAt: null },
  });
  if (existingSegment) {
    return { order, segment: existingSegment }; // idempotent response
  }
}
```

Same logic for `/finish` - if the rider's segment is already marked finished, we return success with the existing data instead of throwing an error.

## Out-of-Order Request Handling

What if `/finish` arrives before `/start` due to network delays?

The system rejects it. You can't finish work you haven't started:

```typescript
const activeSegment = await manager.findOne(OrderSegment, {
  where: { orderId: id, riderId, finishedAt: null },
});

if (!activeSegment) {
  throw new BadRequestException(`Rider ${riderId} has not started work on order ${id}`);
}
```

This is intentional - we require explicit state transitions. The client should retry the `/start` first, then `/finish`.

## Assumptions

- Rider apps will retry failed requests (standard mobile behavior)
- We don't need to know upfront how many riders will handle an order
- A rider can only work on one order segment at a time per order
- Handoff locations are handled externally (out of scope)

## Testing

Use `api.http` with VS Code REST Client extension. The file has a complete flow from user creation through multi-rider handoff.
