import { StateGraph, END, START } from "@langchain/langgraph";
import { ChatOpenAI } from "@langchain/openai";
import { ChatPromptTemplate } from "@langchain/core/prompts";
import { yachts } from "../data/yachts.js";

// Initialize LLM for content understanding
const llm = new ChatOpenAI({
  model: "gpt-4o-mini",
  temperature: 0,
  openAIApiKey: process.env.OPENAI_API_KEY,
});

// ✅ Extract booking details using LLM with sliding window context
async function extractBookingDetailsWithLLM(state) {
  const { conversationHistory, userInput, extractedData } = state;
  
  // Build context from last 5 messages
  const contextMessages = conversationHistory
    .slice(-5)
    .map((msg, idx) => `Message ${idx + 1}: ${msg.text}`)
    .join("\n");
  
  const currentMessage = `Current message: ${userInput}`;
  
  const prompt = ChatPromptTemplate.fromMessages([
    ["system", `You are a booking assistant extracting booking details from conversation history.
    
Available yachts:
${yachts.map(y => `- ${y.name} (${y.id}): ${y.displayName}, Capacity: ${y.capacity}, Price: $${y.pricePerDay}/day`).join("\n")}

Extract the following information from the conversation:
- yacht: Which yacht was selected? (yacht_a, yacht_b, or yacht_c)
- guests: Number of guests (integer)
- date: Booking date (format: DD/MM/YYYY or YYYY-MM-DD)
- days: Number of days (integer, default: 1)

Return ONLY valid JSON with this structure:
{
  "yacht": "yacht_a" | "yacht_b" | "yacht_c" | null,
  "guests": number | null,
  "date": "DD/MM/YYYY" | "YYYY-MM-DD" | null,
  "days": number | null
}

If information is not found, use null.`],
    ["human", `Conversation history (last 5 messages):\n${contextMessages}\n\n${currentMessage}\n\nExtract booking details as JSON:`],
  ]);

  try {
    const response = await llm.invoke(await prompt.formatMessages({}));
    const content = response.content;
    
    // Parse JSON from response
    let extracted = {};
    try {
      // Try to extract JSON from response
      const jsonMatch = content.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        extracted = JSON.parse(jsonMatch[0]);
      }
    } catch (e) {
      console.error("Error parsing LLM response:", e);
    }

    // Merge with existing extracted data
    return {
      ...state,
      extractedData: {
        yacht: extracted.yacht || extractedData?.yacht || null,
        guests: extracted.guests || extractedData?.guests || null,
        date: extracted.date || extractedData?.date || null,
        days: extracted.days || extractedData?.days || 1,
      },
    };
  } catch (error) {
    console.error("LLM extraction error:", error);
    return state; // Return state unchanged on error
  }
}

// ✅ Determine next action based on state and extracted data
function determineNextAction(state) {
  const { currentState, extractedData, language } = state;
  
  // If we have yacht, guests, and date, we can proceed to booking
  if (extractedData?.yacht && extractedData?.guests && extractedData?.date) {
    return {
      ...state,
      currentState: "READY_TO_BOOK",
      response: "ready_to_book",
    };
  }
  
  // If we have yacht but missing other info
  if (extractedData?.yacht && !extractedData?.guests) {
    return {
      ...state,
      currentState: "NEEDS_GUESTS",
      response: language === "ar" 
        ? "يرجى إخبارنا بعدد الضيوف"
        : "Please tell us the number of guests",
    };
  }
  
  if (extractedData?.yacht && extractedData?.guests && !extractedData?.date) {
    return {
      ...state,
      currentState: "NEEDS_DATE",
      response: language === "ar"
        ? "يرجى إخبارنا بالتاريخ المطلوب"
        : "Please tell us your desired date",
    };
  }
  
  // If no yacht selected yet
  if (!extractedData?.yacht) {
    return {
      ...state,
      currentState: "NEEDS_YACHT",
      response: language === "ar"
        ? "يرجى اختيار اليخت"
        : "Please select a yacht",
    };
  }
  
  return state;
}

// ✅ Build LangGraph workflow
function buildBookingGraph() {
  const workflow = new StateGraph({
    phoneNumber: { reducer: (x, y) => y ?? x },
    userInput: { reducer: (x, y) => y ?? x },
    isVoice: { reducer: (x, y) => y ?? x },
    conversationHistory: { reducer: (x, y) => y ?? x },
    currentState: { reducer: (x, y) => y ?? x },
    language: { reducer: (x, y) => y ?? x },
    extractedData: { reducer: (x, y) => y ?? x },
    bookingData: { reducer: (x, y) => y ?? x },
    response: { reducer: (x, y) => y ?? x },
  })
    .addNode("extract_details", extractBookingDetailsWithLLM)
    .addNode("determine_action", determineNextAction)
    .addEdge(START, "extract_details")
    .addEdge("extract_details", "determine_action")
    .addEdge("determine_action", END);

  return workflow.compile();
}

// ✅ Process conversation with LangGraph
export async function processConversationWithLangGraph(phoneNumber, userInput, isVoice, conversationHistory, currentState, language, existingData) {
  const graph = buildBookingGraph();
  
  const initialState = {
    phoneNumber,
    userInput,
    isVoice,
    conversationHistory: conversationHistory || [],
    currentState: currentState || "INITIAL",
    language: language || "en",
    extractedData: existingData || {
      yacht: null,
      guests: null,
      date: null,
      days: 1,
    },
    bookingData: {},
    response: "",
  };

  try {
    const result = await graph.invoke(initialState);
    return result;
  } catch (error) {
    console.error("LangGraph processing error:", error);
    return initialState;
  }
}

export { extractBookingDetailsWithLLM, determineNextAction };

