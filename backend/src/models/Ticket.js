import mongoose from "mongoose";

export const TICKET_STATUSES = ["valid", "checked_in", "cancelled"];

const ticketSchema = new mongoose.Schema(
  {
    ticketCode: { type: String, required: true, unique: true, uppercase: true },
    qrToken: { type: String, required: true },
    eventId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Event",
      required: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    status: { type: String, enum: TICKET_STATUSES, default: "valid" },
    checkedInAt: { type: Date, default: null },
    checkedInBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  { timestamps: true },
);

// A student can hold at most ONE active ticket per event (enforced by the database).
// Cancelled tickets are excluded so a student may re-register after cancelling.
// (Partial index with unique constraint is used to enforce this rule.)
ticketSchema.index(
  { eventId: 1, userId: 1 },
  {
    unique: true,
    partialFilterExpression: { status: { $in: ["valid", "checked_in"] } },
  },
);
ticketSchema.index({ userId: 1, createdAt: -1 });

export default mongoose.model("Ticket", ticketSchema);
