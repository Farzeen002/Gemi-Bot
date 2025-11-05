import axios from "axios";
import { yachts } from "../data/yachts.js";

export const handleIncomingMessage = async (req, res) => {
  const body = req.body;

  try {
    if (body.object) {
      const entry = body.entry?.[0];
      const changes = entry.changes?.[0];
      const message = changes.value.messages?.[0];

      if (message && message.type === "text") {
        const userMessage = message.text.body.toLowerCase();
        const from = message.from; // sender number
        let reply = "Hi 👋 Welcome to Marina Yacht Services!\n\n";

        if (userMessage.includes("hi") || userMessage.includes("hello")) {
          reply += "Would you like to see our available yachts?";
        } else if (userMessage.includes("yacht")) {
          const availableYachts = yachts
            .filter(y => y.available)
            .map(y => `🛥️ ${y.name} — ${y.capacity} people — $${y.pricePerHour}/hr`)
            .join("\n");
          reply = `Here are our available yachts:\n\n${availableYachts}\n\nReply with the yacht name to book.`;
        } else {
          const selected = yachts.find(y => userMessage.includes(y.name.toLowerCase()));
          reply = selected
            ? `✅ You selected ${selected.name}.\nIt’s available at ${selected.location}.\nWould you like to confirm the booking?`
            : "Sorry, I didn’t understand that. Please type 'yacht' to see available yachts.";
        }

        // send reply
        await axios.post(
          `https://graph.facebook.com/v20.0/${process.env.PHONE_NUMBER_ID}/messages`,
          {
            messaging_product: "whatsapp",
            to: from,
            text: { body: reply },
          },
          {
            headers: {
              Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}`,
              "Content-Type": "application/json",
            },
          }
        );
      }

      return res.sendStatus(200);
    }
  } catch (err) {
    console.error("Error handling message:", err);
    res.sendStatus(500);
  }
};
