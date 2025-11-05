import mongoose from "mongoose";

const yachtSchema = new mongoose.Schema({
  id: String,
  name: String,
  displayName: String,
  description: String,
  location: String,
  capacity: Number,
  pricePerDay: Number,
  pricePerHour: Number,
  photos: [String],
  amenities: [String],
  available: { type: Boolean, default: true },
  availabilityStart: Date,
  availabilityEnd: Date,
});

export default mongoose.model("Yacht", yachtSchema);
