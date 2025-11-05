// seedYachts.js
import mongoose from "mongoose";
import Yacht from "./models/Yacht.js";

const seedData = async () => {
  try {
    await mongoose.connect("mongodb://127.0.0.1:27017/marassi");

    await Yacht.deleteMany(); // clear old data (optional)
    await Yacht.create([
      {
        name: "Ocean Pearl",
        description: "Luxury 40ft yacht with modern amenities and sun deck.",
        location: "Marassi Marina",
        capacity: 10,
        pricePerHour: 12000,
        photos: ["https://yourcdn.com/yachts/oceanpearl1.jpg"],
        available: true,
      },
      {
        name: "Sea Breeze",
        description: "Spacious yacht perfect for family outings.",
        location: "Marassi Gulf Dock 3",
        capacity: 8,
        pricePerHour: 9500,
        photos: ["https://yourcdn.com/yachts/seabreeze1.jpg"],
        available: true,
      },
    ]);

    console.log("✅ Yachts added successfully!");
    process.exit(0);
  } catch (err) {
    console.error("❌ Error seeding yachts:", err);
    process.exit(1);
  }
};

seedData();
