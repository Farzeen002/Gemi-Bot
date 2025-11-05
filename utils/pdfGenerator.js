import PDFDocument from "pdfkit";
import fs from "fs";
import path from "path";

export async function generateInvoicePDF(bookingData, outputPath) {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ margin: 50 });
      const stream = fs.createWriteStream(outputPath);
      doc.pipe(stream);

      // Header
      doc.fontSize(20).fillColor("#1a1a1a").text("MARASSI YACHT BOOKING", { align: "center" });
      doc.moveDown();
      doc.fontSize(12).fillColor("#666666").text("Invoice", { align: "center" });
      doc.moveDown(2);

      // Booking Details
      doc.fontSize(14).fillColor("#1a1a1a").text("Booking Details", { underline: true });
      doc.moveDown(0.5);
      doc.fontSize(11).fillColor("#333333");
      doc.text(`Booking ID: ${bookingData.bookingId || "N/A"}`);
      doc.text(`Date: ${new Date(bookingData.date).toLocaleDateString()}`);
      doc.text(`Yacht: ${bookingData.yachtName}`);
      doc.text(`Number of Guests: ${bookingData.guests}`);
      doc.text(`Booking Date: ${bookingData.bookingDate || new Date().toLocaleDateString()}`);
      doc.moveDown();

      // Price Breakdown
      doc.fontSize(14).fillColor("#1a1a1a").text("Price Breakdown", { underline: true });
      doc.moveDown(0.5);
      doc.fontSize(11).fillColor("#333333");
      doc.text(`Base Price (per day): $${bookingData.basePrice?.toLocaleString() || bookingData.totalPrice?.toLocaleString()}`);
      if (bookingData.guestSurcharge) {
        doc.text(`Guest Surcharge: $${bookingData.guestSurcharge.toLocaleString()}`);
      }
      if (bookingData.tax) {
        doc.text(`Tax (5%): $${bookingData.tax.toLocaleString()}`);
      }
      doc.moveDown();

      // Total
      doc.fontSize(16).fillColor("#1a1a1a").text(`Total Amount: $${bookingData.totalPrice.toLocaleString()}`, { align: "right" });
      doc.moveDown(2);

      // Payment Status
      doc.fontSize(12).fillColor(bookingData.paymentStatus === "paid" ? "#00aa00" : "#ff0000");
      doc.text(`Payment Status: ${bookingData.paymentStatus?.toUpperCase() || "PAID"}`, { align: "center" });
      doc.moveDown();

      // Footer
      doc.fontSize(10).fillColor("#999999");
      doc.text("Thank you for choosing Marassi Yacht Services!", { align: "center" });
      doc.text("For inquiries, please contact us at your convenience.", { align: "center" });

      doc.end();
      stream.on("finish", () => resolve(outputPath));
      stream.on("error", reject);
    } catch (error) {
      reject(error);
    }
  });
}
