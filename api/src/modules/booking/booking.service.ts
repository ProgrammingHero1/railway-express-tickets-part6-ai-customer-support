import { createHash } from "node:crypto";

import { ObjectId, type Filter } from "mongodb";

import type { Role } from "../../lib/roles.ts";
import trainService from "../train/train.service.ts";
import bookingRepository from "./booking.repository.ts";
import type { Booking, Ticket } from "./booking.model.ts";

const UUID_V4_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const isValidIdempotencyKey = (value: unknown): value is string =>
  typeof value === "string" && UUID_V4_PATTERN.test(value);

export interface BookingSubmission {
  /** Better Auth user id, taken from the verified session. */
  userId: string;
  trainId: string;
  quantity: number;
  tickets: Ticket[];
  idempotencyKey: string;
}

export type CreateBookingResult =
  | { status: "created"; booking: Booking }
  | { status: "replayed"; booking: Booking }
  | { status: "train_not_found" }
  | { status: "quantity_exceeds_availability"; remainingSeats: number }
  | { status: "idempotency_key_reuse" };

export interface BookingViewer {
  userId: string;
  role: Role;
}

export type GetBookingResult =
  | { status: "found"; booking: Booking }
  | { status: "not_found" };

export interface ListBookingsQuery {
  userId: string;
  role: Role;
  page: number;
  pageSize: number;
  /** Optional approved `GET /bookings?trainId=` filter. */
  trainId?: string;
}

export interface ListBookingsResult {
  bookings: Booking[];
  totalItems: number;
}

/**
 * The approved bookings schema has no separate idempotency-key field or
 * collection. Deriving the opaque provider transaction id from the technical
 * key lets the approved unique `providerTransactionId` index act as the
 * replay anchor without inventing a new collection or schema field.
 */
const providerTransactionIdFor = (
  userId: string,
  idempotencyKey: string
): string => {
  const digest = createHash("sha256")
    .update(`${userId}:${idempotencyKey.toLowerCase()}`)
    .digest("hex");

  return `txn_${digest.slice(0, 32)}`;
};

const sameTickets = (left: Ticket[], right: Ticket[]): boolean =>
  left.length === right.length &&
  left.every(
    (ticket, index) => ticket.passengerName === right[index]?.passengerName
  );

const existingSubmissionResult = (
  existing: Booking,
  input: BookingSubmission
): CreateBookingResult => {
  const sameSubmission =
    existing.userId === input.userId &&
    existing.trainId.toHexString() === input.trainId.toLowerCase() &&
    existing.quantity === input.quantity &&
    sameTickets(existing.tickets, input.tickets);

  return sameSubmission
    ? { status: "replayed", booking: existing }
    : { status: "idempotency_key_reuse" };
};

const createBooking = async (
  input: BookingSubmission
): Promise<CreateBookingResult> => {
  const providerTransactionId = providerTransactionIdFor(
    input.userId,
    input.idempotencyKey
  );

  // Check replay before availability so a retried accepted request keeps its
  // original outcome even if the displayed remaining-seat figure changed.
  const existing = await bookingRepository.findByProviderTransactionId(
    providerTransactionId
  );
  if (existing) {
    return existingSubmissionResult(existing, input);
  }

  const train = await trainService.loadTrainById(input.trainId);
  if (!train) {
    return { status: "train_not_found" };
  }

  // Availability is advisory until payment succeeds (BINV-006). Nothing is
  // held or decremented here.
  const remainingSeats = Math.max(0, train.capacity - train.confirmedCount);
  if (input.quantity > remainingSeats) {
    return { status: "quantity_exceeds_availability", remainingSeats };
  }

  const now = new Date();
  const booking: Booking = {
    _id: new ObjectId(),
    userId: input.userId,
    trainId: new ObjectId(input.trainId),
    providerTransactionId,
    status: "PENDING_PAYMENT",
    quantity: input.quantity,
    tickets: input.tickets,
    totalPaid: null,
    bookingReference: null,
    paymentSucceededAt: null,
    confirmedAt: null,
    refundNotice: null,
    createdAt: now,
    updatedAt: now,
  };

  try {
    await bookingRepository.insert(booking);
    return { status: "created", booking };
  } catch (error) {
    if (!bookingRepository.isDuplicateProviderTransactionId(error)) {
      throw error;
    }

    // A concurrent request with the same key won the insert.
    const raced = await bookingRepository.findByProviderTransactionId(
      providerTransactionId
    );
    if (!raced) {
      throw error;
    }

    return existingSubmissionResult(raced, input);
  }
};

const listBookings = async (
  query: ListBookingsQuery
): Promise<ListBookingsResult> => {
  const skip = (query.page - 1) * query.pageSize;
  const filter: Filter<Booking> = {};

  // Passengers are always scoped to their own session user id. Staff see all.
  if (query.role === "PASSENGER") {
    filter.userId = query.userId;
  }

  // Approved filter (API_DESIGN.md 5.5). It narrows the already-scoped query,
  // so a passenger can never use it to reach another account's bookings.
  if (query.trainId) {
    filter.trainId = new ObjectId(query.trainId);
  }

  const [bookings, totalItems] = await Promise.all([
    bookingRepository.findPage(filter, skip, query.pageSize),
    bookingRepository.count(filter),
  ]);

  return { bookings, totalItems };
};

/**
 * Latest booking for one passenger. The caller must pass the verified session
 * user id, never a request-supplied id.
 */
const getLatestBookingForUser = (userId: string): Promise<Booking | null> =>
  bookingRepository.findLatestByUserId(userId);

const getBooking = async (
  bookingId: string,
  viewer: BookingViewer
): Promise<GetBookingResult> => {
  if (!ObjectId.isValid(bookingId)) {
    return { status: "not_found" };
  }

  const booking = await bookingRepository.findById(new ObjectId(bookingId));
  if (!booking) {
    return { status: "not_found" };
  }

  // A passenger asking for another passenger's booking gets the same 404 as a
  // missing record so existence is never exposed (BINV-014).
  if (viewer.role === "PASSENGER" && booking.userId !== viewer.userId) {
    return { status: "not_found" };
  }

  return { status: "found", booking };
};

export default {
  createBooking,
  listBookings,
  getLatestBookingForUser,
  getBooking,
};
