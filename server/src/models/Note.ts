import mongoose from "mongoose";

const noteSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200,
    },
    content: {
      type: String,
      required: true,
    },
    // For legacy rows, the first content edit increments the missing field from 0.
    contentRevision: { type: Number, default: 1, select: false },
    embeddingJob: {
      type: new mongoose.Schema(
        {
          availableAt: { type: Date, required: true },
          attempts: { type: Number, required: true, default: 0 },
          leaseToken: String,
        },
        { _id: false },
      ),
      select: false,
      default: undefined,
    },
    favoritedAt: Date,
    importKey: { type: String, select: false },
    importFingerprint: { type: String, select: false },
    embedding: {
      type: [Number],
      default: null,
    },
    embeddingStatus: {
      type: String,
      enum: ["success", "failed", "pending"],
      default: "pending",
    },
    tags: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Tag",
      },
    ],
    collections: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Collection",
      },
    ],
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Account",
      required: true,
    },
  },
  { timestamps: true },
);

noteSchema.index({ userId: 1, embeddingStatus: 1 });
noteSchema.index(
  { "embeddingJob.availableAt": 1, _id: 1 },
  {
    name: "scheduled_embeddings",
    partialFilterExpression: {
      embeddingStatus: "pending",
      "embeddingJob.availableAt": { $type: "date" },
    },
  },
);

// select:false does not hide fields on newly constructed documents.
function hideJob(_document: unknown, value: Record<string, unknown>) {
  delete value.embeddingJob;
  return value;
}
noteSchema.set("toJSON", { transform: hideJob });
noteSchema.set("toObject", { transform: hideJob });
noteSchema.index({ userId: 1, createdAt: -1, _id: -1 });
noteSchema.index({ userId: 1, updatedAt: -1, _id: -1 });
noteSchema.index({ userId: 1, collections: 1, createdAt: -1, _id: -1 });
noteSchema.index(
  { userId: 1, importKey: 1 },
  { unique: true, partialFilterExpression: { importKey: { $type: "string" } } },
);

noteSchema.index(
  { userId: 1, favoritedAt: -1, _id: -1 },
  { partialFilterExpression: { favoritedAt: { $type: "date" } } },
);

const Note = mongoose.model("Note", noteSchema);
export default Note;
