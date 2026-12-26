import mongoose from "mongoose";

const isTransactionUnsupported = (err) => {
  const msg = err?.message || "";
  return (
    err?.code === 20 ||
    msg.includes("Transaction numbers are only allowed on a replica set") ||
    msg.includes("sessions are not supported")
  );
};

/**
 * Executes a multi-document database operation inside a MongoDB transaction
 * when running on a replica set / sharded cluster, and falls back gracefully
 * to running without a session on standalone local MongoDB instances.
 */
export const runWithTransactionIfSupported = async (fn) => {
  let session;
  try {
    session = await mongoose.startSession();
    let result;
    await session.withTransaction(async () => {
      result = await fn(session);
    });
    return result;
  } catch (err) {
    if (isTransactionUnsupported(err)) {
      return await fn(null);
    }
    throw err;
  } finally {
    if (session) {
      await session.endSession().catch(() => {});
    }
  }
};
