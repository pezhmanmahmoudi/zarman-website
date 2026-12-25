/** Words of the chat window and its entry points, in both languages. */
export type AssistantCopy = typeof fa;

const fa = {
  launcher: "سؤالی دارید؟",
  launcherLabel: "گفت‌وگو با دستیار زرمان",
  launcherReady: "پاسخ شما آماده است",
  title: "دستیار زرمان",
  subtitle: "پاسخ‌های خودکار",
  welcomeTitle: "سلام، چه کمکی از من برمی‌آید؟",
  welcomeText: "دربارهٔ نرخ دلار استرالیا، کارمزد، مدارک لازم یا مراحل انتقال پول بپرسید تا همین‌جا پاسخ بدهم.",
  safety: "برای امنیت خودتان، رمز عبور و شمارهٔ کارت یا حساب را اینجا ننویسید.",
  previous: "بازگشت به گفت‌وگوی قبلی",
  placeholder: "سؤال خود را بنویسید…",
  send: "ارسال",
  stop: "توقف پاسخ",
  close: "بستن",
  restart: "گفت‌وگوی تازه",
  writing: "در حال نوشتن پاسخ…",
  jump: "رفتن به پایین گفت‌وگو",
  support: "گفت‌وگو با پشتیبانی",
  supportMessage: "سلام، از طریق وب‌سایت زرمان پیام می‌دهم و سؤالی دارم.",
  supportQuestion: "سلام، از طریق وب‌سایت زرمان پیام می‌دهم. سؤالم این است:",
  whatsapp: "واتس‌اپ",
  telegram: "تلگرام",
  you: "شما",
  retry: "تلاش دوباره",
  next: "سؤال‌های بعدی",
  copy: "کپی پاسخ",
  copied: "کپی شد",
  helpful: "این پاسخ مفید بود",
  unhelpful: "این پاسخ مفید نبود",
  thanks: "ممنون از نظر شما.",
  sorry: "متأسفیم. پشتیبانی زرمان می‌تواند شما را راهنمایی کند.",
  estimate: {
    pays: "شما ارسال می‌کنید",
    gets: "دریافتی گیرنده",
    rate: "نرخ تبدیل",
    fee: "کارمزد انتقال",
    noFee: "بدون کارمزد",
    aud: "دلار استرالیا",
    audShort: "دلار",
    toman: "تومان",
    note: "برآورد با آخرین نرخ منتشرشده",
    action: "ثبت درخواست با این مبلغ",
  },
  errors: {
    failed: "پاسخ دریافت نشد. دوباره تلاش کنید یا با پشتیبانی در تماس باشید.",
    cut: "ارتباط قطع شد و پاسخ کامل نشد. دوباره تلاش کنید یا با پشتیبانی در تماس باشید.",
    busy: "دستیار در این لحظه به پرسش‌های زیادی پاسخ می‌دهد. چند لحظه بعد دوباره بپرسید یا با پشتیبانی در تماس باشید.",
    limited: "در چند دقیقهٔ گذشته پرسش‌های زیادی فرستاده‌اید. کمی بعد دوباره بپرسید یا با پشتیبانی در تماس باشید.",
    unavailable: "دستیار در حال حاضر در دسترس نیست. برای پاسخ، با پشتیبانی در واتس‌اپ یا تلگرام در تماس باشید.",
    refusal: "به این سؤال نمی‌توانم پاسخ بدهم. برای راهنمایی، با پشتیبانی زرمان در تماس باشید.",
  },
  ask: {
    faqTitle: "پاسخ سؤالتان را پیدا نکردید؟",
    faqText: "سؤال خود را بنویسید تا دستیار زرمان همین‌جا پاسخ دهد.",
    serviceTitle: "سؤالی دربارهٔ این خدمت دارید؟",
    serviceText: "دستیار زرمان به سؤال‌های شما دربارهٔ مدارک، کارمزد و مراحل این پرداخت پاسخ می‌دهد.",
    placeholder: "سؤال خود را بنویسید",
    button: "بپرسید",
    suggestions: "سؤال‌های پیشنهادی",
  },
};

const en: AssistantCopy = {
  launcher: "Ask Zarman",
  launcherLabel: "Chat with the Zarman assistant",
  launcherReady: "Your answer is ready",
  title: "Zarman assistant",
  subtitle: "Automated answers",
  welcomeTitle: "Hi, how can I help?",
  welcomeText: "Ask about the AUD rate, fees, the documents you need or how a transfer works, and I'll answer right here.",
  safety: "For your security, don't type passwords, card numbers or account numbers here.",
  previous: "Back to the last conversation",
  placeholder: "Type your question…",
  send: "Send",
  stop: "Stop the answer",
  close: "Close",
  restart: "New conversation",
  writing: "Writing an answer…",
  jump: "Go to the end of the conversation",
  support: "Talk to our team",
  supportMessage: "Hello, I'm messaging from the Zarman website and have a question.",
  supportQuestion: "Hello, I'm messaging from the Zarman website. My question is:",
  whatsapp: "WhatsApp",
  telegram: "Telegram",
  you: "You",
  retry: "Try again",
  next: "Next questions",
  copy: "Copy the answer",
  copied: "Copied",
  helpful: "This answer helped",
  unhelpful: "This answer didn't help",
  thanks: "Thanks for letting us know.",
  sorry: "Sorry about that. Our team can help you directly.",
  estimate: {
    pays: "You send",
    gets: "Recipient gets",
    rate: "Exchange rate",
    fee: "Transfer fee",
    noFee: "No fee",
    aud: "AUD",
    audShort: "AUD",
    toman: "Toman",
    note: "Estimate using the latest published rate",
    action: "Request this transfer",
  },
  errors: {
    failed: "No answer came through. Please try again or contact our team.",
    cut: "The connection dropped before the answer was complete. Please try again or contact our team.",
    busy: "The assistant is answering a lot of questions right now. Please ask again in a moment or contact our team.",
    limited: "You've sent a lot of questions in the last few minutes. Please ask again shortly or contact our team.",
    unavailable: "The assistant isn't available right now. Please contact our team on WhatsApp or Telegram.",
    refusal: "I can't answer that one. Please contact the Zarman team for help.",
  },
  ask: {
    faqTitle: "Didn't find your answer?",
    faqText: "Type your question and the Zarman assistant will answer it right here.",
    serviceTitle: "Questions about this service?",
    serviceText: "The Zarman assistant answers questions about the documents, fees and steps for this payment.",
    placeholder: "Type your question",
    button: "Ask",
    suggestions: "Suggested questions",
  },
};

export const assistantCopy = (locale: string): AssistantCopy => (locale === "en" ? en : fa);

type Pair = [fa: string, en: string];

const GENERAL: Pair[] = [
  ["کارمزد انتقال پول چقدر است؟", "What are the transfer fees?"],
  ["برای ثبت درخواست چه مدارکی لازم است؟", "What documents do I need?"],
  ["انتقال پول از استرالیا به ایران چقدر طول می‌کشد؟", "How long does a transfer to Iran take?"],
];

const RATES: Pair[] = [
  ["نرخ امروز دلار استرالیا چند تومان است؟", "What is today's AUD rate?"],
  ["۲٬۰۰۰ دلار استرالیا امروز چند تومان می‌شود؟", "How much toman is 2,000 AUD today?"],
  ["نرخ شخصی‌سازی‌شده چیست؟", "What is a personalised rate?"],
];

const DASHBOARD: Pair[] = [
  ["انجام یک انتقال معمولاً چقدر طول می‌کشد؟", "How long does a transfer usually take?"],
  ["پس از تأیید نرخ، چه مدت برای پرداخت فرصت دارم؟", "After I accept a quote, how long do I have to pay?"],
  ["برای ثبت درخواست تازه چه مدارکی لازم است؟", "What do I need for a new request?"],
];

const ABOUT: Pair[] = [
  ["زرمان در کجا ثبت شده است؟", "Where is Zarman registered?"],
  ["احراز هویت چگونه انجام می‌شود؟", "How does identity verification work?"],
  ["آیا دفتر حضوری دارید؟", "Do you have an office I can visit?"],
];

const SERVICE: Record<string, Pair[]> = {
  "student-remittance": [
    ["چگونه شهریهٔ دانشگاه را از ایران پرداخت کنم؟", "How do I pay university tuition from Iran?"],
    ["برای پرداخت بیمهٔ OSHC چه چیزی لازم است؟", "What do I need to pay for OSHC?"],
    ["هزینهٔ ویزای دانشجویی را هم پرداخت می‌کنید؟", "Can you pay the student visa fee?"],
  ],
  "healthcare-professional-payments": [
    ["هزینهٔ ثبت‌نام AHPRA را چگونه پرداخت کنم؟", "How do I pay my AHPRA registration?"],
    ["برای پرداخت هزینهٔ آزمون چه چیزی باید بفرستم؟", "What do I send to pay an exam fee?"],
    ["پرداخت هزینهٔ آزمون چقدر طول می‌کشد؟", "How long does an exam fee payment take?"],
  ],
  "capital-and-asset-transfer": [
    ["برای انتقال پول فروش ملک چه مدارکی لازم است؟", "What documents do I need to move property sale proceeds?"],
    ["سقف هر انتقال چقدر است؟", "What is the limit per transfer?"],
    ["انتقال مبلغ‌های بزرگ چگونه انجام می‌شود؟", "How do large transfers work?"],
  ],
  "business-payment-infrastructure": [
    ["آیا پرداخت‌های تجاری را انجام می‌دهید؟", "Do you handle business payments?"],
    ["برای پرداخت فاکتور شرکت چه مدارکی لازم است؟", "What documents do I need to pay a company invoice?"],
    ["ثبت حساب شرکت چگونه انجام می‌شود؟", "How do I set up a business account?"],
  ],
};

const OTHER_SERVICE: Pair[] = [
  ["هزینهٔ این خدمت چقدر است؟", "What does this service cost?"],
  ["برای این خدمت چه مدارکی لازم است؟", "What documents does this service need?"],
  ["چگونه برای این خدمت درخواست ثبت کنم؟", "How do I submit a request for this service?"],
];

/** Three questions that fit the page the visitor is on. */
export function suggestionsFor(pathname: string, locale: string): string[] {
  const [, , section, slug] = pathname.split("/");
  let pairs = GENERAL;
  if (section === "rates") pairs = RATES;
  else if (section === "about") pairs = ABOUT;
  else if (section === "dashboard") pairs = DASHBOARD;
  else if (section === "services" && slug) pairs = SERVICE[slug] ?? OTHER_SERVICE;
  return pairs.map(([faText, enText]) => (locale === "en" ? enText : faText));
}
