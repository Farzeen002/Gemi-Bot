// In-memory conversation state management
const userStates = new Map();
const userTimeouts = new Map();
const userMessageHistory = new Map(); // Store last 5 messages per user

const STATES = {
  INITIAL: "INITIAL",
  LANGUAGE_SELECTED: "LANGUAGE_SELECTED",
  YACHT_SELECTED: "YACHT_SELECTED",
  DATE_SELECTED: "DATE_SELECTED",
  GUESTS_ENTERED: "GUESTS_ENTERED",
  PAYMENT_PENDING: "PAYMENT_PENDING",
  PAYMENT_SUCCESS: "PAYMENT_SUCCESS",
  PAYMENT_FAILED: "PAYMENT_FAILED",
};

let timeoutCallback = null;

export function setTimeoutCallback(callback) {
  timeoutCallback = callback;
}

export function getUserState(phoneNumber) {
  return userStates.get(phoneNumber) || { state: STATES.INITIAL, language: null, data: {} };
}

export function setUserState(phoneNumber, state, data = {}) {
  const currentState = getUserState(phoneNumber);
  userStates.set(phoneNumber, {
    ...currentState,
    state,
    ...data,
  });
  resetTimeout(phoneNumber);
}

export function updateUserData(phoneNumber, data) {
  const currentState = getUserState(phoneNumber);
  userStates.set(phoneNumber, {
    ...currentState,
    data: { ...currentState.data, ...data },
  });
  resetTimeout(phoneNumber);
}

export function addUserMessage(phoneNumber, message) {
  if (!userMessageHistory.has(phoneNumber)) {
    userMessageHistory.set(phoneNumber, []);
  }
  const history = userMessageHistory.get(phoneNumber);
  history.push({ text: message, timestamp: Date.now() });
  // Keep only last 5 messages
  if (history.length > 5) {
    history.shift();
  }
}

export function getUserMessages(phoneNumber) {
  return userMessageHistory.get(phoneNumber) || [];
}

export function clearUserState(phoneNumber) {
  userStates.delete(phoneNumber);
  userMessageHistory.delete(phoneNumber);
  clearTimeout(phoneNumber);
}

function resetTimeout(phoneNumber) {
  clearTimeout(phoneNumber);
  
  const timeoutId = setTimeout(() => {
    const state = getUserState(phoneNumber);
    if (state.state !== STATES.PAYMENT_SUCCESS) {
      // Send thank you message before clearing
      if (timeoutCallback) {
        timeoutCallback(phoneNumber, state.language || "en");
      }
      userStates.delete(phoneNumber);
      userMessageHistory.delete(phoneNumber);
      userTimeouts.delete(phoneNumber);
    }
  }, 60000); // 1 minute timeout
  
  userTimeouts.set(phoneNumber, timeoutId);
}

function clearTimeout(phoneNumber) {
  const timeoutId = userTimeouts.get(phoneNumber);
  if (timeoutId) {
    clearTimeout(timeoutId);
    userTimeouts.delete(phoneNumber);
  }
}

export { STATES };
