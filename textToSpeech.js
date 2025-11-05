import gTTS from "gtts";

export async function textToSpeech(text, filename = "reply.mp3") {
  return new Promise((resolve, reject) => {
    try {
      const isArabic = /[\u0600-\u06FF]/.test(text);
      const lang = isArabic ? "ar" : "en";
      const tts = new gTTS(text, lang);
      tts.save(filename, (err) => {
        if (err) return reject(err);
        resolve(filename);
      });
    } catch (err) {
      reject(err);
    }
  });
}
