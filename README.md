# Marassi Yacht Booking WhatsApp Bot

A comprehensive WhatsApp chatbot for yacht booking with multilingual support (English/Arabic), payment processing, and PDF invoice generation.

## Features

- ✅ Bilingual Support (English & Arabic)
- ✅ Interactive Button Navigation
- ✅ Voice Message Support
- ✅ PDF Document Sharing (Azure Blob Storage)
- ✅ Yacht Selection & Details
- ✅ Booking Management
- ✅ Razorpay Payment Integration
- ✅ Automated PDF Invoice Generation
- ✅ Conversation State Management
- ✅ Auto-timeout handling (1 minute inactivity)

## Workflow

1. **Initial Greeting**: User receives bilingual greeting with language selection buttons
2. **Language Selection**: User chooses English or Arabic
3. **PDF & Yacht Options**: System sends PDF from Azure and displays 3 yacht options
4. **Yacht Details**: Selected yacht details (capacity, pricing, amenities, availability)
5. **Date Selection**: User selects from available dates (April 12-18, 2025)
6. **Guest Count**: User enters number of guests
7. **Price Calculation**: System calculates total with surcharges and tax
8. **Payment**: Razorpay payment integration
9. **Invoice**: PDF invoice generated and sent after successful payment

## Installation

1. Install dependencies:
```bash
npm install
```

2. Set up environment variables in `.env`:
```env
WHATSAPP_TOKEN=your_whatsapp_access_token
PHONE_NUMBER_ID=your_phone_number_id
VERIFY_TOKEN=your_verify_token
OPENAI_API_KEY=your_openai_api_key
GEMINI_API_KEY=your_gemini_api_key
RAZORPAY_KEY_ID=your_razorpay_key_id
RAZORPAY_KEY_SECRET=your_razorpay_key_secret
AZURE_PDF_FILENAME=https://pdfing.blob.core.windows.net/pdfing?sp=r&st=...
```

3. Start the server:
```bash
npm start
```

## Environment Variables

See `.env.example` for all required environment variables.

## Project Structure

```
├── server.js                 # Main server file
├── controllers/
│   └── whatsappcontroller.js # WhatsApp controller (legacy)
├── routes/
│   └── whatsapp.js          # WhatsApp routes (legacy)
├── models/
│   └── Yacht.js             # Yacht MongoDB model
├── data/
│   └── yachts.js            # Yacht data
├── utils/
│   ├── conversationState.js # State management
│   ├── razorpay.js          # Payment integration
│   └── pdfGenerator.js      # PDF invoice generation
├── textToSpeech.js          # Voice synthesis
└── invoices/                # Generated invoices (created at runtime)
```

## API Endpoints

- `GET /webhook` - Webhook verification
- `POST /webhook` - WhatsApp message handling
- `POST /payment-webhook` - Razorpay payment callbacks

## Yacht Data

Default yachts are configured in `data/yachts.js`:
- **Yacht A**: Luxury Cruiser (12 guests, $5,000/day)
- **Yacht B**: Premium Experience (18 guests, $7,500/day)
- **Yacht C**: Ultimate Luxury (25 guests, $12,000/day)

All yachts are available from April 12-18, 2025.

## Payment Flow

1. User selects yacht, date, and guest count
2. System calculates: Base Price + Guest Surcharge + Tax (5%)
3. Razorpay order created
4. Payment processed
5. PDF invoice generated and sent
6. Booking confirmed

## Voice Support

- Voice messages are transcribed using Google Gemini 2.5 Flash
- Replies are sent as voice using gTTS
- Buttons are always displayed as text (WhatsApp limitation)

## Timeout Handling

- Users inactive for 1 minute receive a thank you message
- State is cleared automatically
- Exception: Successful payment states are preserved

## Notes

- WhatsApp buttons have a limit of 3 buttons per message
- Date selection is limited to first 3 available dates
- Payment is auto-simulated for testing (2-second delay)
- PDFs are generated in `./invoices/` directory
- Temporary audio files are auto-cleaned

## License

ISC 
