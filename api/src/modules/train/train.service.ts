import { ObjectId, type Filter } from "mongodb";

import { trainCollection, type NewTrain, type Train } from "./train.model.ts";

export type TrainFilter = {
  origin?: string;
  destination?: string;
};

/** Fields a staff client may change after creation (PERM-007). */
export type TrainUpdate = Partial<
  Pick<
    Train,
    | "name"
    | "number"
    | "origin"
    | "destination"
    | "departureTime"
    | "arrivalTime"
    | "fare"
  >
>;

/** Public catalog projection: ownership and the counter stay internal. */
export type PublicTrainDetail = Omit<Train, "createdBy" | "confirmedCount">;

const escapeRegex = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const loadTrains = async (filter?: TrainFilter): Promise<Train[]> => {
  const query: Filter<Train> = {};

  // Basic route search: case-insensitive partial station names. Dated-service
  // matching stays deferred under DAMB-001.
  if (filter?.origin) {
    query.origin = {
      $regex: escapeRegex(filter.origin),
      $options: "i",
    };
  }
  if (filter?.destination) {
    query.destination = {
      $regex: escapeRegex(filter.destination),
      $options: "i",
    };
  }

  // `createdBy` is internal ownership metadata and is not part of the public
  // train search response.
  return trainCollection.find(query, { projection: { createdBy: 0 } }).toArray();
};

const loadTrainById = (trainId: string): Promise<Train | null> => {
  if (!ObjectId.isValid(trainId)) {
    return Promise.resolve(null);
  }

  return trainCollection.findOne({ _id: trainId });
};

/**
 * Public single-train read (GET /trains/{trainId}). `createdBy` is internal and
 * `confirmedCount` is never exposed by the catalog projection.
 */
const loadPublicTrainById = (trainId: string): Promise<PublicTrainDetail | null> => {
  if (!ObjectId.isValid(trainId)) {
    return Promise.resolve(null);
  }

  return trainCollection.findOne<PublicTrainDetail>(
    { _id: trainId },
    { projection: { createdBy: 0, confirmedCount: 0 } }
  );
};

/**
 * Updates only the approved staff fields (PERM-007). Capacity, the counter, and
 * ownership are never part of the update, so they cannot be overwritten.
 */
const updateTrain = (
  trainId: string,
  input: TrainUpdate
): Promise<Train | null> => {
  if (!ObjectId.isValid(trainId)) {
    return Promise.resolve(null);
  }

  return trainCollection.findOneAndUpdate(
    { _id: trainId },
    { $set: { ...input, updatedAt: new Date().toISOString() } },
    { returnDocument: "after", projection: { createdBy: 0 } }
  );
};

const createTrain = async (
  input: NewTrain,
  createdBy: string
): Promise<Train> => {
  const now = new Date().toISOString();
  const train: Train = {
    _id: new ObjectId().toHexString(),
    ...input,
    timezone: "Asia/Dhaka",
    capacity: 100,
    confirmedCount: 0,
    createdBy,
    createdAt: now,
    updatedAt: now,
  };

  await trainCollection.insertOne(train);
  return train;
};

export default {
  loadTrains,
  loadTrainById,
  loadPublicTrainById,
  createTrain,
  updateTrain,
};
