import dotenv from "dotenv";
dotenv.config();

import mongoose from "mongoose";
import Yacht from "./models/Yacht.js";
import express from "express";
import fetch from "node-fetch";
import bodyParser from "body-parser";

import fs from "fs";
import FormData from "form-data";
import OpenAI from "openai";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { textToSpeech as gttsTTS } from "./textToSpeech.js";
import { yachts } from "./data/yachts.js";
import { getUserState, setUserState, updateUserData, clearUserState, STATES, setTimeoutCallback, addUserMessage, getUserMessages } from "./utils/conversationState.js";
import { createPaymentOrder, verifyPaymentSignature } from "./utils/razorpay.js";
import { generateInvoicePDF } from "./utils/pdfGenerator.js";
import { processConversationWithLangGraph } from "./utils/langgraphHandler.js";

mongoose.connect("mongodb://127.0.0.1:27017/marassi", {
  useNewUrlParser: true,
  useUnifiedTopology: true,
});
mongoose.connection.on("connected", () => console.log("✅ MongoDB connected"));

// ✅ Express Setup
const app = express();
app.use(bodyParser.json());

const verifyToken = process.env.VERIFY_TOKEN;
const ACCESS_TOKEN = process.env.WHATSAPP_TOKEN;
const PHONE_NUMBER_ID = process.env.PHONE_NUMBER_ID;
const AZURE_PDF_FILENAME = process.env.AZURE_PDF_FILENAME || "https://pdfing.blob.core.windows.net/pdfing?sp=r&st=2025-11-04T09:44:36Z&se=2025-11-04T17:59:36Z&spr=https&sv=2024-11-04&sr=c&sig=7w1DiRzWDmtfllEr8cycZToJPwBaPxz%2BfwOhCBU6YRw%3D";
const isOpenRouter = process.env.OPENAI_API_KEY?.startsWith("sk-or-");

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
  baseURL: isOpenRouter
    ? "https://openrouter.ai/api/v1"
    : "https://api.openai.com/v1",
});

// ✅ Gemini Setup (for transcription + audio replies)
const genAI = new GoogleGenerativeAI(
  process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || ""
);
const geminiModel = genAI.getGenerativeModel({ model: "gemini-2.5-flash" });

// ✅ Webhook Verification
app.get("/webhook", (req, res) => {
  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];

  if (mode === "subscribe" && token === verifyToken) {
    console.log("✅ Webhook verified successfully!");
    res.status(200).send(challenge);
  } else {
    console.log("❌ Webhook verification failed!");
    res.sendStatus(403);
  }
});

// ✅ Handle Incoming Messages
app.post("/webhook", async (req, res) => {
  const body = req.body;
  if (!body.object) return res.sendStatus(404);

  const entry = body.entry?.[0];
  const changes = entry?.changes?.[0];
  const messages = changes?.value?.messages;
  const metadata = changes?.value?.metadata;

  if (messages && metadata) {
    const msg = messages[0];
    const from = msg.from;
    let text = "";
    let isVoice = false;

    // 🎧 If user sends voice message
    if (msg.type === "audio") {
      isVoice = true;
      const audioId = msg.audio.id;
      const mediaUrl = await getMediaUrl(audioId);

      if (mediaUrl) {
        text = await transcribeAudio(mediaUrl);
        console.log(`🎧 Transcribed (${from}): ${text}`);
      } else {
        text = "Sorry, I couldn't fetch your voice message.";
      }
    }
    // 💬 If user sends text message
    else if (msg.type === "text") {
      text = msg.text?.body || "";
    }
    // 🔘 If user interacts with button
    else if (msg.type === "interactive") {
      const interactive = msg.interactive;
      if (interactive.type === "button_reply") {
        text = interactive.button_reply.id;
      } else if (interactive.type === "list_reply") {
        text = interactive.list_reply.id;
      }
    }

    // Handle the conversation flow
    if (text && text.trim()) {
      addUserMessage(from, text);
    }
    await handleConversation(from, text, isVoice);
  }

  res.sendStatus(200);
});

// ✅ Generate Multilingual Reply
async function generateMultilingualReply(message) {
  if (!message.trim()) return "Could you please repeat that?";

  const aiResponse = await openai.chat.completions.create({
    model: "gpt-4o-mini",
    messages: [
      {
        role: "system",
        content:
          "You are Marina, a friendly yacht booking assistant for Marassi Gulf. Reply in the same language as the user's message (Arabic or English).",
      },
      { role: "user", content: message },
    ],
  });

  return aiResponse.choices[0].message.content.trim();
}

// ✅ Send Text Message (legacy function for compatibility)
async function sendWhatsAppMessage(to, text) {
  await sendTextMessage(to, text, []);
}

// ✅ Send Audio Message
async function sendAudioMessage(to, mediaId) {
  const url = `https://graph.facebook.com/v21.0/${PHONE_NUMBER_ID}/messages`;

  const response = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${ACCESS_TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to,
      type: "audio",
      audio: { id: mediaId },
    }),
  });

  if (!response.ok) {
    console.error("❌ Failed to send audio:", await response.text());
  } else {
    console.log(`✅ Audio reply sent to ${to}`);
  }
}

// ✅ Upload Audio to WhatsApp
async function uploadAudioToWhatsApp(filePath) {
  try {
    const url = `https://graph.facebook.com/v21.0/${PHONE_NUMBER_ID}/media`;

    const formData = new FormData();
    formData.append("file", fs.createReadStream(filePath));
    formData.append("messaging_product", "whatsapp");
    formData.append("type", "audio/mpeg");

    const response = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${ACCESS_TOKEN}` },
      body: formData,
    });

    const data = await response.json();
    return data.id;
  } catch (err) {
    console.error("❌ Upload error:", err);
    return null;
  }
}

// ✅ Get WhatsApp Media URL
async function getMediaUrl(mediaId) {
  try {
    const res = await fetch(`https://graph.facebook.com/v20.0/${mediaId}`, {
      headers: { Authorization: `Bearer ${ACCESS_TOKEN}` },
    });
    const data = await res.json();
    return data.url || null;
  } catch (err) {
    console.error("❌ Error fetching media URL:", err);
    return null;
  }
}

// ✅ Transcribe Audio using Gemini 2.5 Flash
async function transcribeAudio(mediaUrl) {
  try {
    console.log("🎧 Fetching WhatsApp media...");
    const response = await fetch(mediaUrl, {
      headers: { Authorization: `Bearer ${ACCESS_TOKEN}` },
    });

    if (!response.ok) throw new Error(`Fetch audio failed: ${response.statusText}`);
    const buffer = Buffer.from(await response.arrayBuffer());
    const base64Audio = buffer.toString("base64");

    console.log("🎙️ Transcribing with Gemini 2.5 Flash...");
    const result = await geminiModel.generateContent({
      contents: [
        {
          role: "user",
          parts: [
            { text: "Transcribe this audio. Return only the transcript, preserve language." },
            { inlineData: { data: base64Audio, mimeType: "audio/ogg" } },
          ],
        },
      ],
      generationConfig: { temperature: 0 },
    });

    const transcript = result?.response?.text?.() || result?.response?.candidates?.[0]?.content?.parts?.[0]?.text;
    return transcript?.trim() || "Sorry, couldn’t transcribe that.";
  } catch (err) {
    console.error("❌ Transcription error:", err);
    return "Sorry, I couldn’t process that voice message.";
  }

}

// ✅ Generate Voice Reply using Gemini audio
export async function generateVoiceReply(text, outputPath = "./reply.mp3") {
  console.log("🎤 Generating voice reply using gTTS fallback...");
  const file = await gttsTTS(text, outputPath);
  return file;
}

// ✅ Payment Webhook (for Razorpay callbacks)
app.post("/payment-webhook", async (req, res) => {
  const { order_id, payment_id, signature, status } = req.body;
  
  if (status === "paid" && verifyPaymentSignature(order_id, payment_id, signature)) {
    console.log("✅ Payment successful:", payment_id);
  }
  
  res.sendStatus(200);
});

// ✅ Main Conversation Handler
async function handleConversation(phoneNumber, userInput, isVoice = false) {
  const userState = getUserState(phoneNumber);
  const state = userState.state;
  const language = userState.language || "en";

  console.log(`📱 User ${phoneNumber} - State: ${state}, Input: ${userInput}`);

  // Handle button interactions first (highest priority)
  if (userInput.startsWith("lang_") || userInput.startsWith("yacht_") || userInput.startsWith("date_") || userInput.startsWith("guests_") || userInput.startsWith("pay_") || userInput.startsWith("retry_")) {
    await handleButtonInteraction(phoneNumber, userInput, isVoice);
    return;
  }

  // Initial greeting - only if state is INITIAL and no language selected
  if (state === STATES.INITIAL && !userState.language) {
    if (!userInput.trim() || userInput.toLowerCase().includes("hi") || userInput.toLowerCase().includes("hello") || userInput.toLowerCase().includes("مرحبا")) {
      await sendInitialGreeting(phoneNumber, isVoice);
      return;
    }
  }

  // Language selection via text (fallback if buttons not used)
  if ((state === STATES.INITIAL || !userState.language) && userInput.trim()) {
    const inputLower = userInput.toLowerCase();
    if (inputLower.includes("english") || inputLower.includes("en") || inputLower.includes("انجليزي")) {
      setUserState(phoneNumber, STATES.LANGUAGE_SELECTED, { language: "en" });
      await sendYachtOptions(phoneNumber, "en", isVoice);
      return;
    } else if (inputLower.includes("arabic") || inputLower.includes("ar") || inputLower.includes("عربي") || inputLower.includes("العربية")) {
      setUserState(phoneNumber, STATES.LANGUAGE_SELECTED, { language: "ar" });
      await sendYachtOptions(phoneNumber, "ar", isVoice);
      return;
    }
  }

  // If yacht is selected, use LangGraph for better content understanding with sliding window
  if (state === STATES.YACHT_SELECTED || state === STATES.DATE_SELECTED || state === STATES.GUESTS_ENTERED) {
    const conversationHistory = getUserMessages(phoneNumber);
    const existingData = userState.data.extractedData || {};
    
    try {
      // Use LangGraph for intelligent content understanding
      const langgraphResult = await processConversationWithLangGraph(
        phoneNumber,
        userInput,
        isVoice,
        conversationHistory,
        state,
        language,
        existingData
      );
      
      // If LangGraph extracted complete booking details
      if (langgraphResult.extractedData?.yacht && langgraphResult.extractedData?.guests && langgraphResult.extractedData?.date) {
        // Find yacht object from ID
        const yacht = yachts.find(y => y.id === langgraphResult.extractedData.yacht);
        if (yacht) {
          updateUserData(phoneNumber, { 
            selectedYacht: yacht,
            extractedData: langgraphResult.extractedData
          });
          await processExtractedBooking(phoneNumber, {
            yacht: yacht,
            guests: langgraphResult.extractedData.guests,
            date: langgraphResult.extractedData.date,
            days: langgraphResult.extractedData.days || 1
          }, language, isVoice);
          return;
        }
      }
      
      // If LangGraph determined we need more info
      if (langgraphResult.response && langgraphResult.response !== "ready_to_book") {
        await sendMessage(phoneNumber, langgraphResult.response, [], isVoice);
        return;
      }
    } catch (error) {
      console.error("LangGraph processing error:", error);
      // Fallback to regex-based extraction
      const extractedDetails = extractBookingDetailsFromHistory(phoneNumber, userInput);
      if (extractedDetails && extractedDetails.yacht && extractedDetails.guests) {
        await processExtractedBooking(phoneNumber, extractedDetails, language, isVoice);
        return;
      }
    }
  }

  // Handle date selection state - ask for guests (fallback)
  if (state === STATES.DATE_SELECTED) {
    const guests = parseInt(userInput);
    if (!isNaN(guests) && guests > 0) {
      await processGuestsInput(phoneNumber, guests, language, isVoice);
    } else {
      const msg = language === "ar" 
        ? "يرجى إدخال عدد صحيح من الضيوف"
        : "Please enter a valid number of guests";
      await sendMessage(phoneNumber, msg, [], isVoice);
    }
    return;
  }

  // Default: send greeting if we don't understand
  if (!userState.language || state === STATES.INITIAL) {
    await sendInitialGreeting(phoneNumber, isVoice);
  }
}

// ✅ Extract booking details from conversation history
function extractBookingDetailsFromHistory(phoneNumber, currentInput) {
  const userState = getUserState(phoneNumber);
  const history = getUserMessages(phoneNumber);
  const allMessages = [...history, { text: currentInput }].map(m => m.text.toLowerCase()).join(" ");
  
  const details = {
    yacht: userState.data.selectedYacht || null,
    guests: null,
    date: null,
    days: 1 // Default to 1 day
  };

  // Extract yacht if not already selected
  if (!details.yacht) {
    for (const yacht of yachts) {
      if (allMessages.includes(yacht.name.toLowerCase()) || 
          allMessages.includes(yacht.id.toLowerCase()) ||
          allMessages.includes("yacht a") || 
          allMessages.includes("yacht b") || 
          allMessages.includes("yacht c")) {
        details.yacht = yacht;
        break;
      }
    }
  }

  // Extract guest count
  const guestPatterns = [
    /(\d+)\s*(?:guests?|people|persons?|ضيوف?|أشخاص?)/i,
    /(?:guests?|people|persons?|ضيوف?|أشخاص?)\s*:?\s*(\d+)/i,
    /\b(\d+)\s*(?:guests?|people|persons?)\b/i,
  ];
  
  for (const pattern of guestPatterns) {
    const match = allMessages.match(pattern);
    if (match) {
      details.guests = parseInt(match[1]);
      break;
    }
  }
  
  // Try simple number extraction if no pattern matched
  if (!details.guests) {
    const numbers = allMessages.match(/\b(\d+)\b/g);
    if (numbers && numbers.length > 0) {
      const lastNumber = parseInt(numbers[numbers.length - 1]);
      if (lastNumber > 0 && lastNumber < 100) { // Reasonable guest count
        details.guests = lastNumber;
      }
    }
  }

  // Extract date
  const datePatterns = [
    /(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})/,
    /(?:date|on|for|تاريخ)\s*:?\s*(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})/i,
  ];
  
  for (const pattern of datePatterns) {
    const match = allMessages.match(pattern);
    if (match) {
      details.date = match[1];
      break;
    }
  }

  // Extract number of days
  const daysPatterns = [
    /(\d+)\s*(?:days?|nights?|أيام?|ليال?)/i,
    /(?:for|duration|مدة)\s*:?\s*(\d+)\s*(?:days?|nights?|أيام?|ليال?)/i,
  ];
  
  for (const pattern of daysPatterns) {
    const match = allMessages.match(pattern);
    if (match) {
      details.days = parseInt(match[1]);
      break;
    }
  }

  return details.yacht ? details : null;
}

// ✅ Process extracted booking details
async function processExtractedBooking(phoneNumber, details, language, isVoice) {
  const userState = getUserState(phoneNumber);
  
  // Update yacht if extracted
  if (details.yacht && !userState.data.selectedYacht) {
    setUserState(phoneNumber, STATES.YACHT_SELECTED, { yachtId: details.yacht.id });
    updateUserData(phoneNumber, { selectedYacht: details.yacht });
  }

  const yacht = userState.data.selectedYacht || details.yacht;
  
  if (!yacht) {
    // Still need yacht selection
    const msg = language === "ar"
      ? "يرجى اختيار اليخت أولاً"
      : "Please select a yacht first";
    await sendMessage(phoneNumber, msg, [], isVoice);
    return;
  }

  if (!details.guests) {
    const msg = language === "ar"
      ? "كم عدد الضيوف الذين تريد إضافتهم؟\n\nيرجى كتابة العدد فقط (مثل: 5)"
      : "How many guests would you like to add?\n\nPlease enter the number only (e.g., 5)";
    setUserState(phoneNumber, STATES.YACHT_SELECTED);
    await sendMessage(phoneNumber, msg, [], isVoice);
    return;
  }

  if (!details.date) {
    // Use first available date as default
    details.date = yacht.availabilityStart.toISOString().split('T')[0];
  }

  // Process with extracted details
  updateUserData(phoneNumber, { 
    selectedDate: details.date,
    numberOfDays: details.days || 1
  });
  
  await processGuestsInput(phoneNumber, details.guests, language, isVoice);
}

// ✅ Handle Button Interactions
async function handleButtonInteraction(phoneNumber, buttonId, isVoice) {
  const userState = getUserState(phoneNumber);
  const language = userState.language || "en";

  if (buttonId.startsWith("lang_")) {
    const lang = buttonId === "lang_ar" ? "ar" : "en";
    setUserState(phoneNumber, STATES.LANGUAGE_SELECTED, { language: lang });
    await sendYachtOptions(phoneNumber, lang, isVoice);
  } else if (buttonId.startsWith("yacht_")) {
    const yachtId = buttonId.replace("yacht_", "");
    const yacht = yachts.find(y => y.id === yachtId);
    if (yacht) {
      setUserState(phoneNumber, STATES.YACHT_SELECTED, { yachtId: yachtId });
      updateUserData(phoneNumber, { selectedYacht: yacht });
      await sendYachtDetails(phoneNumber, yacht, language, isVoice);
    }
  } else if (buttonId === "pay_proceed") {
    setUserState(phoneNumber, STATES.PAYMENT_PENDING);
    await initiatePayment(phoneNumber, language, isVoice);
  } else if (buttonId === "retry_payment") {
    setUserState(phoneNumber, STATES.PAYMENT_PENDING);
    await initiatePayment(phoneNumber, language, isVoice);
  }
}

// ✅ Send Initial Greeting
async function sendInitialGreeting(phoneNumber, isVoice) {
  const greetingText = `👋 Hi! Welcome to Marassi Yacht Booking!\n\nمرحباً! مرحباً بك في حجز يخت مراسي!\n\nHow can I assist you with yacht booking today?\nكيف يمكنني مساعدتك في حجز اليخت اليوم؟\n\nPlease select your preferred language:\nيرجى اختيار لغتك المفضلة:`;
  
  const buttons = [
    { id: "lang_en", title: "English 🇬🇧" },
    { id: "lang_ar", title: "العربية 🇸🇦" }
  ];

  await sendMessage(phoneNumber, greetingText, buttons, isVoice);
}

// ✅ Send Yacht Options
async function sendYachtOptions(phoneNumber, language, isVoice) {
  const message = language === "ar"
    ? "يرجى اختيار اليخت الذي تفضل:"
    : "Please select your preferred yacht:";

  const buttons = [
    { id: "yacht_yacht_a", title: "Yacht A" },
    { id: "yacht_yacht_b", title: "Yacht B" },
    { id: "yacht_yacht_c", title: "Yacht C" }
  ];

  await sendMessage(phoneNumber, message, buttons, isVoice);
}

// ✅ Send Yacht Details
async function sendYachtDetails(phoneNumber, yacht, language, isVoice) {
  const startDate = yacht.availabilityStart.toLocaleDateString();
  const endDate = yacht.availabilityEnd.toLocaleDateString();

  let details = "";
  if (language === "ar") {
    details = `🛥️ ${yacht.displayName}\n\n`;
    details += `📋 الوصف: ${yacht.description}\n\n`;
    details += `👥 عدد الضيوف: ${yacht.capacity}\n\n`;
    details += `💰 السعر: $${yacht.pricePerDay.toLocaleString()} / يوم\n\n`;
    details += `✨ المرافق:\n${yacht.amenities.map(a => `• ${a}`).join("\n")}\n\n`;
    details += `📅 التوفر: ${startDate} - ${endDate}\n\n`;
    details += `يرجى إخباري:\n1. عدد الضيوف\n2. التاريخ المطلوب\n\nمثال: "5 ضيوف في 15/4/2025"`;
  } else {
    details = `🛥️ ${yacht.displayName}\n\n`;
    details += `📋 Description: ${yacht.description}\n\n`;
    details += `👥 Guest Capacity: ${yacht.capacity}\n\n`;
    details += `💰 Price: $${yacht.pricePerDay.toLocaleString()} / day\n\n`;
    details += `✨ Amenities:\n${yacht.amenities.map(a => `• ${a}`).join("\n")}\n\n`;
    details += `📅 Availability: ${startDate} - ${endDate}\n\n`;
    details += `Please provide:\n1. Number of guests\n2. Desired date\n\nExample: "5 guests on 15/4/2025"`;
  }

  await sendMessage(phoneNumber, details, [], isVoice);
}

// ✅ Process Guests Input
async function processGuestsInput(phoneNumber, guests, language, isVoice) {
  const userState = getUserState(phoneNumber);
  const yacht = userState.data.selectedYacht;

  if (!yacht) {
    await sendMessage(phoneNumber, "Error: No yacht selected", [], isVoice);
    return;
  }

  // Extract number of days from user input or use default
  const numberOfDays = userState.data.numberOfDays || 1;
  const selectedDate = userState.data.selectedDate || yacht.availabilityStart.toISOString().split('T')[0];

  // Calculate pricing
  const basePrice = yacht.pricePerDay * numberOfDays;
  const guestSurcharge = guests > yacht.capacity ? (guests - yacht.capacity) * 200 * numberOfDays : 0;
  const subtotal = basePrice + guestSurcharge;
  const tax = subtotal * 0.05; // 5% tax
  const totalPrice = subtotal + tax;

  // Store booking data
  updateUserData(phoneNumber, {
    guests: guests,
    basePrice: basePrice,
    guestSurcharge: guestSurcharge,
    tax: tax,
    totalPrice: totalPrice,
    numberOfDays: numberOfDays,
    selectedDate: selectedDate
  });
  setUserState(phoneNumber, STATES.GUESTS_ENTERED);

  // Generate billing summary
  const bookingId = `BK${Date.now()}`;

  let billingMessage = "";
  if (language === "ar") {
    billingMessage = `📋 ملخص الحجز:\n\n`;
    billingMessage += `🆔 معرف الحجز: ${bookingId}\n`;
    billingMessage += `🛥️ اليخت: ${yacht.displayName}\n`;
    billingMessage += `📅 التاريخ: ${selectedDate}\n`;
    billingMessage += `📆 عدد الأيام: ${numberOfDays}\n`;
    billingMessage += `👥 عدد الضيوف: ${guests}\n\n`;
    billingMessage += `💰 تفاصيل السعر:\n`;
    billingMessage += `السعر الأساسي (${numberOfDays} يوم): $${basePrice.toLocaleString()}\n`;
    if (guestSurcharge > 0) {
      billingMessage += `رسوم الضيوف الإضافيين: $${guestSurcharge.toLocaleString()}\n`;
    }
    billingMessage += `الضريبة (5%): $${tax.toLocaleString()}\n\n`;
    billingMessage += `💵 المبلغ الإجمالي: $${totalPrice.toLocaleString()}`;
  } else {
    billingMessage = `📋 Booking Summary:\n\n`;
    billingMessage += `🆔 Booking ID: ${bookingId}\n`;
    billingMessage += `🛥️ Yacht: ${yacht.displayName}\n`;
    billingMessage += `📅 Date: ${selectedDate}\n`;
    billingMessage += `📆 Number of Days: ${numberOfDays}\n`;
    billingMessage += `👥 Number of Guests: ${guests}\n\n`;
    billingMessage += `💰 Price Breakdown:\n`;
    billingMessage += `Base Price (${numberOfDays} day${numberOfDays > 1 ? 's' : ''}): $${basePrice.toLocaleString()}\n`;
    if (guestSurcharge > 0) {
      billingMessage += `Guest Surcharge: $${guestSurcharge.toLocaleString()}\n`;
    }
    billingMessage += `Tax (5%): $${tax.toLocaleString()}\n\n`;
    billingMessage += `💵 Total Amount: $${totalPrice.toLocaleString()}`;
  }

  updateUserData(phoneNumber, { bookingId: bookingId });

  // Generate payment link
  await generatePaymentLink(phoneNumber, language, isVoice);
}

// ✅ Generate Payment Link
async function generatePaymentLink(phoneNumber, language, isVoice) {
  const userState = getUserState(phoneNumber);
  const bookingData = userState.data;

  if (!bookingData.totalPrice) {
    await sendMessage(phoneNumber, "Error calculating price", [], isVoice);
    return;
  }

  try {
    const order = await createPaymentOrder(bookingData.totalPrice, "USD", bookingData.bookingId);
    setUserState(phoneNumber, STATES.PAYMENT_PENDING, { razorpayOrderId: order.id });

    // Generate payment link text with all details
    let paymentMessage = "";
    if (language === "ar") {
      paymentMessage = `✅ تم إنشاء طلب الدفع بنجاح!\n\n`;
      paymentMessage += `📋 تفاصيل الحجز:\n`;
      paymentMessage += `🆔 معرف الحجز: ${bookingData.bookingId}\n`;
      paymentMessage += `🛥️ اليخت: ${bookingData.selectedYacht.displayName}\n`;
      paymentMessage += `📅 التاريخ: ${bookingData.selectedDate}\n`;
      paymentMessage += `📆 عدد الأيام: ${bookingData.numberOfDays || 1}\n`;
      paymentMessage += `👥 عدد الضيوف: ${bookingData.guests}\n\n`;
      paymentMessage += `💰 المبلغ الإجمالي: $${bookingData.totalPrice.toLocaleString()}\n\n`;
      paymentMessage += `🔗 رابط الدفع:\n`;
      paymentMessage += `https://razorpay.com/payment-button/pl_${order.id}/view/\n\n`;
      paymentMessage += `أو استخدم معرف الطلب: ${order.id}`;
    } else {
      paymentMessage = `✅ Payment order created successfully!\n\n`;
      paymentMessage += `📋 Booking Details:\n`;
      paymentMessage += `🆔 Booking ID: ${bookingData.bookingId}\n`;
      paymentMessage += `🛥️ Yacht: ${bookingData.selectedYacht.displayName}\n`;
      paymentMessage += `📅 Date: ${bookingData.selectedDate}\n`;
      paymentMessage += `📆 Number of Days: ${bookingData.numberOfDays || 1}\n`;
      paymentMessage += `👥 Number of Guests: ${bookingData.guests}\n\n`;
      paymentMessage += `💰 Total Amount: $${bookingData.totalPrice.toLocaleString()}\n\n`;
      paymentMessage += `🔗 Payment Link:\n`;
      paymentMessage += `https://razorpay.com/payment-button/pl_${order.id}/view/\n\n`;
      paymentMessage += `Or use Order ID: ${order.id}`;
    }

    await sendMessage(phoneNumber, paymentMessage, [], isVoice);

  } catch (error) {
    console.error("Payment error:", error);
    await handlePaymentFailure(phoneNumber, language, isVoice);
  }
}

// ✅ Initiate Payment
async function initiatePayment(phoneNumber, language, isVoice) {
  await generatePaymentLink(phoneNumber, language, isVoice);
}

// ✅ Process Payment Success
async function processPaymentSuccess(phoneNumber, orderId, language, isVoice) {
  const userState = getUserState(phoneNumber);
  const bookingData = userState.data;

  setUserState(phoneNumber, STATES.PAYMENT_SUCCESS);

  // Generate PDF invoice
  const pdfPath = `./invoices/invoice_${bookingData.bookingId}.pdf`;
  if (!fs.existsSync("./invoices")) {
    fs.mkdirSync("./invoices", { recursive: true });
  }

  try {
    await generateInvoicePDF({
      bookingId: bookingData.bookingId,
      yachtName: bookingData.selectedYacht.displayName,
      date: bookingData.selectedDate,
      guests: bookingData.guests,
      basePrice: bookingData.basePrice,
      guestSurcharge: bookingData.guestSurcharge,
      tax: bookingData.tax,
      totalPrice: bookingData.totalPrice,
      paymentStatus: "paid",
      bookingDate: new Date().toISOString()
    }, pdfPath);

    // Upload and send PDF
    const mediaId = await uploadPDFToWhatsApp(pdfPath);
    if (mediaId) {
      await sendDocumentMessage(phoneNumber, mediaId);
    }

    const successMessage = language === "ar"
      ? "✅ تم تأكيد الدفع بنجاح!\n\nتم إرسال الفاتورة إليك.\n\nشكراً لاختيارك مراسي يخت! نأمل أن تستمتع بتجربتك."
      : "✅ Payment confirmed successfully!\n\nInvoice has been sent to you.\n\nThank you for choosing Marassi Yacht! We hope you enjoy your experience.";

    await sendMessage(phoneNumber, successMessage, [], isVoice);

    // Clear user state after successful payment
    setTimeout(() => {
      clearUserState(phoneNumber);
    }, 60000);

  } catch (error) {
    console.error("PDF generation error:", error);
    const fallbackMessage = language === "ar"
      ? "✅ تم تأكيد الدفع! سيتم إرسال الفاتورة قريباً."
      : "✅ Payment confirmed! Invoice will be sent shortly.";
    await sendMessage(phoneNumber, fallbackMessage, [], isVoice);
  }
}

// ✅ Handle Payment Failure
async function handlePaymentFailure(phoneNumber, language, isVoice) {
  setUserState(phoneNumber, STATES.PAYMENT_FAILED);

  const failureMessage = language === "ar"
    ? "❌ فشلت عملية الدفع. يرجى المحاولة مرة أخرى."
    : "❌ Payment failed. Please try again.";

  const buttons = [{ id: "retry_payment", title: language === "ar" ? "إعادة المحاولة" : "Try Again" }];
  await sendMessage(phoneNumber, failureMessage, buttons, isVoice);
}

// ✅ Send Message (with buttons support and voice handling)
async function sendMessage(to, text, buttons = [], isVoice = false) {
  if (isVoice && buttons.length === 0) {
    // Generate voice reply for voice messages
    try {
      const audioFile = `./temp_audio_${Date.now()}.mp3`;
      await gttsTTS(text, audioFile);
      const mediaId = await uploadAudioToWhatsApp(audioFile);
      if (mediaId) {
        await sendAudioMessage(to, mediaId);
      } else {
        await sendTextMessage(to, text, buttons);
      }
      if (fs.existsSync(audioFile)) {
        fs.unlinkSync(audioFile);
      }
    } catch (error) {
      console.error("Voice generation error:", error);
      await sendTextMessage(to, text, buttons);
    }
  } else {
    // Always use text with buttons
    await sendTextMessage(to, text, buttons);
  }
}

// ✅ Send Text Message with Buttons
async function sendTextMessage(to, text, buttons = []) {
  const url = `https://graph.facebook.com/v21.0/${PHONE_NUMBER_ID}/messages`;

  let payload = {
    messaging_product: "whatsapp",
    to,
    type: "text",
    text: { body: text },
  };

  // Add buttons if provided
  if (buttons.length > 0 && buttons.length <= 3) {
    payload = {
      messaging_product: "whatsapp",
      to,
      type: "interactive",
      interactive: {
        type: "button",
        body: { text: text },
        action: {
          buttons: buttons.map(btn => ({
            type: "reply",
            reply: {
              id: btn.id,
              title: btn.title
            }
          }))
        }
      }
    };
  }

  const response = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${ACCESS_TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    const err = await response.text();
    console.error("❌ Failed to send message:", err);
  } else {
    console.log(`✅ Message sent to ${to}`);
  }
}

// ✅ Send PDF Document
async function sendPDF(to, pdfUrl) {
  try {
    // Download PDF from Azure
    const response = await fetch(pdfUrl);
    if (!response.ok) throw new Error("Failed to download PDF");

    const buffer = Buffer.from(await response.arrayBuffer());
    const tempPath = `./temp_pdf_${Date.now()}.pdf`;
    fs.writeFileSync(tempPath, buffer);

    // Upload to WhatsApp
    const mediaId = await uploadPDFToWhatsApp(tempPath);
    if (mediaId) {
      await sendDocumentMessage(to, mediaId);
    }

    // Cleanup
    if (fs.existsSync(tempPath)) {
      fs.unlinkSync(tempPath);
    }
  } catch (error) {
    console.error("Error sending PDF:", error);
  }
}

// ✅ Upload PDF to WhatsApp
async function uploadPDFToWhatsApp(filePath) {
  try {
    const url = `https://graph.facebook.com/v21.0/${PHONE_NUMBER_ID}/media`;

    const formData = new FormData();
    formData.append("file", fs.createReadStream(filePath));
    formData.append("messaging_product", "whatsapp");
    formData.append("type", "application/pdf");

    const response = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${ACCESS_TOKEN}` },
      body: formData,
    });

    const data = await response.json();
    return data.id;
  } catch (err) {
    console.error("❌ Upload error:", err);
    return null;
  }
}

// ✅ Send Document Message
async function sendDocumentMessage(to, mediaId) {
  const url = `https://graph.facebook.com/v21.0/${PHONE_NUMBER_ID}/messages`;

  const response = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${ACCESS_TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to,
      type: "document",
      document: { id: mediaId },
    }),
  });

  if (!response.ok) {
    console.error("❌ Failed to send document:", await response.text());
  } else {
    console.log(`✅ Document sent to ${to}`);
  }
}

// ✅ Setup timeout callback for inactive users
setTimeoutCallback(async (phoneNumber, language) => {
  const thankYouMessage = language === "ar"
    ? "شكراً لاختيارك مراسي! يرجى العودة قريباً لاستكشاف يخوتنا 🌊"
    : "Thank you for choosing Marassi! Please get back soon to explore our yachts 🌊";
  await sendMessage(phoneNumber, thankYouMessage, [], false);
});


// ✅ Start Server
app.listen(3000, () => {
  console.log("🚀 Marassi WhatsApp bot running on port 3000");
});
