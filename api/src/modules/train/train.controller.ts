import type { Request, Response } from "express";

import { sendError } from "../../lib/http-error.ts";
import trainService, { type TrainUpdate } from "./train.service.ts";
import type { NewTrain } from "./train.model.ts";

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const OBJECT_ID_PATTERN = /^[a-fA-F0-9]{24}$/;

type ValidationResult =
  | { ok: true; value: NewTrain }
  | { ok: false; message: string };

type TextResult = { ok: true; value: string } | { ok: false; error: string };

function text(value: unknown, label: string, maxLength: number): TextResult {
  if (typeof value !== "string" || value.trim().length === 0) {
    return { ok: false, error: `${label} is required.` };
  }
  if (value.trim().length > maxLength) {
    return {
      ok: false,
      error: `${label} must be ${maxLength} characters or fewer.`,
    };
  }
  return { ok: true, value: value.trim() };
}

function validateTrain(body: Record<string, unknown>): ValidationResult {
  const name = text(body.name, "Train name", 80);
  if (!name.ok) return { ok: false, message: name.error };

  const number = text(body.number, "Train number", 40);
  if (!number.ok) return { ok: false, message: number.error };

  const origin = text(body.origin, "Origin", 80);
  if (!origin.ok) return { ok: false, message: origin.error };

  const destination = text(body.destination, "Destination", 80);
  if (!destination.ok) return { ok: false, message: destination.error };

  if (typeof body.departureTime !== "string" || !TIME_PATTERN.test(body.departureTime)) {
    return { ok: false, message: "Departure time must use HH:mm (24-hour)." };
  }

  if (typeof body.arrivalTime !== "string" || !TIME_PATTERN.test(body.arrivalTime)) {
    return { ok: false, message: "Arrival time must use HH:mm (24-hour)." };
  }

  const fare = body.fare;
  if (typeof fare !== "object" || fare === null || Array.isArray(fare)) {
    return { ok: false, message: "Fare must include amountMinor and currency." };
  }

  const { amountMinor, currency } = fare as Record<string, unknown>;
  if (
    typeof amountMinor !== "number" ||
    !Number.isSafeInteger(amountMinor) ||
    amountMinor <= 0
  ) {
    return { ok: false, message: "Fare amountMinor must be a positive integer." };
  }

  if (currency !== "BDT") {
    return { ok: false, message: "Fare currency must be BDT." };
  }

  return {
    ok: true,
    value: {
      name: name.value,
      number: number.value,
      origin: origin.value,
      destination: destination.value,
      departureTime: body.departureTime,
      arrivalTime: body.arrivalTime,
      fare: { amountMinor, currency: "BDT" },
    },
  };
}

type UpdateValidationResult =
  | { ok: true; value: TrainUpdate }
  | { ok: false; message: string };

/**
 * Validates a partial staff update. Only the fields a client may change are
 * read; everything else in the body is ignored so it cannot be written.
 */
function validateTrainUpdate(
  body: Record<string, unknown>
): UpdateValidationResult {
  const value: TrainUpdate = {};
  const textFields = [
    ["name", "Train name", 80],
    ["number", "Train number", 40],
    ["origin", "Origin", 80],
    ["destination", "Destination", 80],
  ] as const;

  for (const [key, label, maxLength] of textFields) {
    if (!(key in body)) continue;
    const parsed = text(body[key], label, maxLength);
    if (!parsed.ok) return { ok: false, message: parsed.error };
    value[key] = parsed.value;
  }

  if ("departureTime" in body) {
    if (
      typeof body.departureTime !== "string" ||
      !TIME_PATTERN.test(body.departureTime)
    ) {
      return { ok: false, message: "Departure time must use HH:mm (24-hour)." };
    }
    value.departureTime = body.departureTime;
  }

  if ("arrivalTime" in body) {
    if (
      typeof body.arrivalTime !== "string" ||
      !TIME_PATTERN.test(body.arrivalTime)
    ) {
      return { ok: false, message: "Arrival time must use HH:mm (24-hour)." };
    }
    value.arrivalTime = body.arrivalTime;
  }

  if ("fare" in body) {
    const fare = body.fare;
    if (typeof fare !== "object" || fare === null || Array.isArray(fare)) {
      return {
        ok: false,
        message: "Fare must include amountMinor and currency.",
      };
    }

    const { amountMinor, currency } = fare as Record<string, unknown>;
    if (
      typeof amountMinor !== "number" ||
      !Number.isSafeInteger(amountMinor) ||
      amountMinor <= 0
    ) {
      return {
        ok: false,
        message: "Fare amountMinor must be a positive integer.",
      };
    }
    if (currency !== "BDT") {
      return { ok: false, message: "Fare currency must be BDT." };
    }
    value.fare = { amountMinor, currency: "BDT" };
  }

  if (Object.keys(value).length === 0) {
    return { ok: false, message: "Provide at least one field to update." };
  }

  return { ok: true, value };
}

const queryText = (value: unknown) =>
  typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : null;

const getAllTrains = async (req: Request, res: Response) => {
  const originValue = req.query.origin;
  const destinationValue = req.query.destination;

  if (
    (originValue !== undefined && typeof originValue !== "string") ||
    (destinationValue !== undefined && typeof destinationValue !== "string")
  ) {
    sendError(
      res,
      400,
      "VALIDATION_ERROR",
      "origin and destination must be strings."
    );
    return;
  }

  const origin = queryText(originValue);
  const destination = queryText(destinationValue);

  const trains = await trainService.loadTrains(
    origin || destination
      ? {
          ...(origin ? { origin } : {}),
          ...(destination ? { destination } : {}),
        }
      : undefined
  );
  res.send({ data: trains });
};

const createTrain = async (req: Request, res: Response) => {
  const body = req.body;
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    sendError(res, 400, "VALIDATION_ERROR", "Request body must be a JSON object.");
    return;
  }

  // Capacity and confirmedCount are server-owned (BINV-001).
  if ("capacity" in body || "confirmedCount" in body) {
    sendError(
      res,
      403,
      "CAPACITY_CHANGE_FORBIDDEN",
      "Train capacity is fixed at 100 and cannot be set or changed."
    );
    return;
  }

  const validated = validateTrain(body as Record<string, unknown>);
  if (!validated.ok) {
    sendError(res, 400, "VALIDATION_ERROR", validated.message);
    return;
  }

  // Ownership comes from the verified session set by requireRole, never from
  // the request body. Owner scoping for management is not part of PERM-007
  // yet, so this is stored as metadata only.
  const session = res.locals.session as
    | { user?: { id?: unknown } }
    | undefined;
  const createdBy =
    typeof session?.user?.id === "string" ? session.user.id : null;

  if (!createdBy) {
    sendError(res, 401, "UNAUTHENTICATED", "Authentication required.");
    return;
  }

  const train = await trainService.createTrain(validated.value, createdBy);
  res.status(201).json({ data: train });
};

const getTrain = async (req: Request, res: Response) => {
  const trainId = req.params.trainId;
  if (typeof trainId !== "string" || !OBJECT_ID_PATTERN.test(trainId)) {
    sendError(res, 404, "NOT_FOUND", "Train not found.");
    return;
  }

  const train = await trainService.loadPublicTrainById(trainId);
  if (!train) {
    sendError(res, 404, "NOT_FOUND", "Train not found.");
    return;
  }

  res.json({ data: train });
};

const updateTrain = async (req: Request, res: Response) => {
  const trainId = req.params.trainId;
  if (typeof trainId !== "string" || !OBJECT_ID_PATTERN.test(trainId)) {
    sendError(res, 404, "NOT_FOUND", "Train not found.");
    return;
  }

  const body = req.body;
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    sendError(res, 400, "VALIDATION_ERROR", "Request body must be a JSON object.");
    return;
  }

  // Capacity and confirmedCount are server-owned (BINV-001, PERM-008).
  if ("capacity" in body || "confirmedCount" in body) {
    sendError(
      res,
      403,
      "CAPACITY_CHANGE_FORBIDDEN",
      "Train capacity is fixed at 100 and cannot be set or changed."
    );
    return;
  }

  const validated = validateTrainUpdate(body as Record<string, unknown>);
  if (!validated.ok) {
    sendError(res, 400, "VALIDATION_ERROR", validated.message);
    return;
  }

  const train = await trainService.updateTrain(trainId, validated.value);
  if (!train) {
    sendError(res, 404, "NOT_FOUND", "Train not found.");
    return;
  }

  res.json({ data: train });
};

export default {
  getAllTrains,
  getTrain,
  createTrain,
  updateTrain,
};
