import mongoose from "mongoose";

export const CATEGORIES = [
  "Technical",
  "Cultural",
  "Workshop",
  "Seminar",
  "Sports",
];
export const EVENT_STATUSES = ["draft", "published", "cancelled", "completed"];

const eventSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 140 },
    slug: { type: String, required: true, unique: true, lowercase: true },
    description: { type: String, required: true, maxlength: 5000 },
    category: { type: String, enum: CATEGORIES, required: true },
    venue: { type: String, required: true, trim: true, maxlength: 200 },
    startTime: { type: Date, required: true },
    endTime: { type: Date, required: true },
    capacity: { type: Number, required: true, min: 1 },
    registeredCount: { type: Number, default: 0, min: 0 },
    checkedInCount: { type: Number, default: 0, min: 0 },
    bannerUrl: { type: String, default: "" },
    organizerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    assignedGatekeepers: [
      { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    ],
    status: { type: String, enum: EVENT_STATUSES, default: "published" },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  },
);

eventSchema.virtual("remainingSeats").get(function remainingSeats() {
  return Math.max(0, this.capacity - this.registeredCount);
});

// Accelerates the public discovery feed (filter + chronological sort).
eventSchema.index({ status: 1, startTime: 1, category: 1 });
eventSchema.index({ organizerId: 1, startTime: -1 });
eventSchema.index({ assignedGatekeepers: 1 });

export default mongoose.model("Event", eventSchema);
