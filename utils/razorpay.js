import Razorpay from "razorpay";
import crypto from "crypto";

let razorpay = null;

// Initialize Razorpay only if credentials are provided
if (process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET) {
  razorpay = new Razorpay({
    key_id: process.env.RAZORPAY_KEY_ID,
    key_secret: process.env.RAZORPAY_KEY_SECRET,
  });
}

export async function createPaymentOrder(amount, currency = "USD", receiptId) {
  if (!razorpay) {
    // Return mock order for testing if Razorpay not configured
    console.warn("⚠️ Razorpay not configured, returning mock order");
    return {
      id: `order_mock_${Date.now()}`,
      amount: amount * 100,
      currency: currency,
      receipt: receiptId || `receipt_${Date.now()}`,
      status: "created"
    };
  }
  
  try {
    const options = {
      amount: amount * 100, // Convert to paise/cents
      currency: currency,
      receipt: receiptId || `receipt_${Date.now()}`,
      payment_capture: 1,
    };

    const order = await razorpay.orders.create(options);
    return order;
  } catch (error) {
    console.error("Razorpay order creation error:", error);
    throw error;
  }
}

export function verifyPaymentSignature(orderId, paymentId, signature) {
  if (!process.env.RAZORPAY_KEY_SECRET) {
    return false;
  }

  const text = `${orderId}|${paymentId}`;
  const generatedSignature = crypto
    .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
    .update(text)
    .digest("hex");

  return generatedSignature === signature;
}

export { razorpay };