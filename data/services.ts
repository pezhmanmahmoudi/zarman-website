import { formatLocalizedNumber } from "@/lib/numbers";
import { SERVICE_FEES, serviceFeeAud } from "@/lib/service-fees";

const { travelBooking, refund } = SERVICE_FEES;
const fa = (value: number) => formatLocalizedNumber(value, "fa");
const en = (value: number) => formatLocalizedNumber(value, "en");
/** Worked examples follow the fee rule, so the pages cannot drift from what the form charges. */
const feeRows = (rule: { percent: number; maxAud: number }, amounts: number[], row: (amount: number, fee: number) => string) =>
  amounts.map((amount) => `    ${row(amount, serviceFeeAud(amount, rule))}`).join("\n");
const enRow = (amount: number, fee: number) => `<tr><td>AUD ${en(amount)}</td><td>AUD ${en(fee)}</td></tr>`;
const faRow = (amount: number, fee: number) => `<tr><td>${fa(amount)} دلار استرالیا</td><td>${fa(fee)} دلار</td></tr>`;

export interface Service {
  slug: string;
  locale: "en" | "fa";
  title: string;
  metaTitle: string;
  metaDescription: string;
  h1: string;
  description: string;
  bodyHtml: string;
}

export const services: Service[] = [
  // ──────────────────────────── ENGLISH ────────────────────────────────────
  {
    slug: "student-remittance",
    locale: "en",
    title: "Student Remittance",
    metaTitle: "Student Tuition & Payments: Iran to Australia",
    metaDescription: "Arrange Australian tuition, OSHC, visa and living-cost payments from Iran. Confirm payment availability, the quoted AUD rate, fees and required documents.",
    h1: "AUD Remittance for Students Migrating to Australia",
    description:
      "Explore payments for Australian tuition, visa charges, accommodation and OSHC insurance. Confirm availability, the quoted rate and any fees for your payment.",
    bodyHtml: `
<h2>Who Is This Service For?</h2>
<p>Iranian students studying in Australia, or families in Iran supporting students, who need to make regular AUD payments including tuition fees, OSHC health insurance, student visa charges, and accommodation deposits.</p>

<h2>What Payments Are Covered?</h2>
<ul>
  <li><strong>University tuition fees</strong> — confirm the institution and its accepted payment method</li>
  <li><strong>OSHC health insurance</strong> — check the cover requirements for your visa</li>
  <li><strong>Student visa application fees</strong> — paid to the Department of Home Affairs</li>
  <li><strong>Accommodation and living costs</strong> — rent bonds, utilities, general living expenses</li>
  <li><strong>English language test fees</strong> — IELTS, PTE, TOEFL</li>
</ul>

<h2>Why Use Zarman for Student Payments?</h2>
<p>Student payments often have strict deadlines set by universities. Share the due date and payment instructions with our team before arranging the transfer. We will confirm the expected processing time and the documents needed. Any loyalty discount depends on approved transaction volume and current pricing settings.</p>

<h2>How to Request a Student Payment</h2>
<ol>
  <li><strong>Create an account:</strong> <a href="/en/register">register for free</a> and complete identity verification.</li>
  <li><strong>Complete your profile:</strong> enter your full profile details, including your address.</li>
  <li><strong>Submit a transaction request:</strong> attach the institution's invoice or payment link and note the payment deadline.</li>
  <li><strong>Confirm the details:</strong> before you transfer funds, confirm the quoted rate, any fees and the expected settlement time with our team.</li>
</ol>

<h2>What Should You Prepare?</h2>
<p>For tuition, keep the invoice or offer letter that shows the amount, the payee and the due date. For OSHC or a rental bond, keep the insurer's invoice or the lease details. Our team may ask for other documents depending on the payment.</p>

<h2>Related Guides</h2>
<ul>
  <li><a href="/en/rates">Today's AUD to toman rate</a></li>
  <li><a href="/en/blog/send-money-iran-to-australia">Send money from Iran to Australia: toman to AUD</a></li>
  <li><a href="/en/blog/aud-to-irt-exchange-rate-guide">AUD to toman: how to compare transfer quotes</a></li>
</ul>
<p>Our support team is available on WhatsApp for any questions.</p>
`,
  },
  {
    slug: "healthcare-professional-payments",
    locale: "en",
    title: "Healthcare Professional Payments",
    metaTitle: "Healthcare Exam & Registration Payments in Australia",
    metaDescription: "Enquire about payments from Iran for Australian healthcare exams and registration. Confirm the payee, currency, payment method, fees and processing time.",
    h1: "AUD Payments for Healthcare Professionals Registering in Australia",
    description:
      "Enquire about payments for healthcare exams, assessments and registration, including AMC, PESCI, OET and Ahpra. Payment currency and accepted methods depend on the organisation.",
    bodyHtml: `
<h2>Who Is This Service For?</h2>
<p>Iranian doctors, dentists, nurses, pharmacists and allied health professionals going through the Australian registration process who need to make AUD payments for exams, assessments and registration bodies.</p>

<h2>Covered Exam and Registration Fees</h2>
<ul>
  <li><strong>AMC (Australian Medical Council)</strong> — MCQ and clinical examination fees</li>
  <li><strong>PESCI (Pre-employment Structured Clinical Interview)</strong> — check requirements with the Medical Board of Australia</li>
  <li><strong>ADC (Australian Dental Council)</strong> — written and practical exam fees</li>
  <li><strong>NCLEX / OSCE</strong> — nursing registration examination fees</li>
  <li><strong>OET (Occupational English Test)</strong> — language proficiency test for healthcare</li>
  <li><strong>AHPRA registration fees</strong> — annual registration with the Australian Health Practitioner Regulation Agency</li>
</ul>

<h2>Why Timing Matters</h2>
<p>Many healthcare exam registrations have payment deadlines tied to exam booking windows. Share the official booking deadline, invoice and accepted payment methods with our team. Confirm availability and the expected settlement time before relying on a transfer for an exam booking.</p>

<h2>How to Request an Exam or Registration Payment</h2>
<ol>
  <li><strong>Create an account:</strong> <a href="/en/register">register</a> and complete identity verification.</li>
  <li><strong>Complete your profile:</strong> enter your full profile details, including your address.</li>
  <li><strong>Submit a payment request:</strong> attach the payment link or invoice issued by the examination or registration body.</li>
  <li><strong>Confirm the details:</strong> confirm the payment requirements, the quoted rate, any fees and the expected settlement time with our team.</li>
</ol>

<h2>What to Check Before You Pay</h2>
<p>Use the payee details and fee information supplied by the examination or registration body. Check the currency on the invoice, the exact amount and the booking deadline, and share all three with our team when you submit your request.</p>

<h2>Related Guides</h2>
<ul>
  <li><a href="/en/rates">Today's AUD to toman rate</a></li>
  <li><a href="/en/blog/send-money-iran-to-australia">Send money from Iran to Australia: toman to AUD</a></li>
</ul>
`,
  },
  {
    slug: "capital-and-asset-transfer",
    locale: "en",
    title: "Capital & Asset Transfer",
    metaTitle: "Capital Transfers Between Australia and Iran",
    metaDescription: "Enquire about transferring property sale proceeds, inheritance and personal capital between Australia and Iran. Discuss eligibility, documents and a personalised quote.",
    h1: "Secure Large Capital & Asset Transfers Between Australia and Iran",
    description:
      "Discuss a transfer of personal capital, property sale proceeds or family assets between Australia and Iran. Availability, documentation and settlement timing are assessed for your circumstances.",
    bodyHtml: `
<h2>When Do You Need This?</h2>
<p>Large cross-border transfers arise in several situations: selling property in Iran or Australia, repatriating family inheritance, transferring savings when relocating, or consolidating family assets across the two countries.</p>

<h2>How Zarman Handles Large Transfers</h2>
<p>Contact our team with the amount, purpose, source of funds and intended recipient. We can discuss the information needed to assess your request and provide a quote if the transfer can be supported.</p>

<h2>Compliance and Documentation</h2>
<p>Depending on the transaction, you may be asked for source-of-funds information, sale or inheritance documents and recipient details. The required checks and documents are assessed for each request.</p>

<h2>What Information Is Needed?</h2>
<ul>
  <li><strong>Amount and direction:</strong> how much you want to move, and whether it is from Iran to Australia or from Australia to Iran</li>
  <li><strong>Purpose:</strong> for example a property sale, an inheritance or savings when relocating</li>
  <li><strong>Source of funds:</strong> documents that show where the money came from</li>
  <li><strong>Recipient:</strong> the full details of the person or account receiving the funds</li>
</ul>

<h2>Start a Large Transfer</h2>
<p><a href="/en/register">Register</a> and complete KYC verification, then contact our team directly via WhatsApp to discuss your transfer requirements and receive a personalised quote.</p>

<h2>Related Guides</h2>
<ul>
  <li><a href="/en/blog/send-money-iran-to-australia">Send money from Iran to Australia: toman to AUD</a></li>
  <li><a href="/en/blog/send-money-australia-to-iran">How to send money to Iran from Australia</a></li>
  <li><a href="/en/blog/can-you-send-money-to-iran">Can you send money to Iran from Australia?</a></li>
</ul>
`,
  },
  {
    slug: "business-payment-infrastructure",
    locale: "en",
    title: "Business Payment Infrastructure",
    metaTitle: "Business Payments Between Australia and Iran",
    metaDescription: "Discuss commercial payment requirements between Australia and Iran with Zarman. Confirm supported transactions, business documents, costs and settlement arrangements.",
    h1: "Enterprise AUD/IRT Payment Infrastructure for Businesses",
    description:
      "Discuss business payments and cross-border settlement requirements with our team. Support depends on the parties, purpose, documentation and payment arrangements for the transaction.",
    bodyHtml: `
<h2>What Is Offset Settlement?</h2>
<p>Offset settlement refers to matching payment obligations in opposite directions. It does not remove the need to assess the parties, purpose and applicable restrictions. Contact our team to discuss which settlement arrangements, if any, can support your business payment.</p>

<h2>Use Cases</h2>
<ul>
  <li><strong>Import/export payments</strong> — settling invoices between Australian and Iranian trading partners</li>
  <li><strong>Service contracts</strong> — paying Iranian contractors or suppliers from Australian accounts</li>
  <li><strong>Payroll</strong> — salary payments for staff in either jurisdiction</li>
  <li><strong>Liquidity management</strong> — managing treasury positions across the two markets</li>
</ul>

<h2>Enterprise Onboarding</h2>
<p>Business onboarding may require company registration details, information about owners and controllers, invoices and the purpose of payments. Our team will explain the checks needed for your circumstances. <a href="/en/register">Register your business</a> or contact us to discuss your specific requirements.</p>

<h2>Related Guides</h2>
<ul>
  <li><a href="/en/blog/can-you-send-money-to-iran">Can you send money to Iran from Australia?</a></li>
  <li><a href="/en/rates">Today's AUD to toman rate</a></li>
</ul>
`,
  },
  {
    slug: "hotel-and-flight-booking",
    locale: "en",
    title: "Hotel & Flight Payments",
    metaTitle: "Pay for Hotels and Flights from Iran in AUD",
    metaDescription: `Pay for a hotel booking or plane ticket from Iran. Send us the payment link and we pay in AUD. The booking fee is ${en(travelBooking.percent)}%, up to AUD ${en(travelBooking.maxAud)}.`,
    h1: "Pay for Hotel Bookings and Flights",
    description:
      `If you want to book a hotel or a flight on an international website, send us its payment link and we pay for it in Australian dollars. The booking fee is ${en(travelBooking.percent)}% of the amount, up to AUD ${en(travelBooking.maxAud)}.`,
    bodyHtml: `
<h2>Who Is This Service For?</h2>
<p>If you live in Iran and do not have an international bank card, or you want to pay for a family member's trip, you can leave the hotel or flight payment to Zarman.</p>

<h2>Which Payments Can We Make?</h2>
<ul>
  <li><strong>Hotels and accommodation:</strong> on the hotel's own website or a booking website that gives you a payment link.</li>
  <li><strong>Plane tickets:</strong> on the website of the airline or travel agency.</li>
</ul>

<h2>How Much Is the Booking Fee?</h2>
<p>The booking fee is ${en(travelBooking.percent)}% of the amount and never more than AUD ${en(travelBooking.maxAud)}. It is added to the ordinary transfer fee: transfers under AUD {{feeThreshold}} have a flat AUD {{appliedFee}} fee, and larger transfers have none. The two fees together are never more than AUD ${en(travelBooking.maxTotalAud)}.</p>
<table>
  <thead>
    <tr><th>Booking amount</th><th>Booking fee</th></tr>
  </thead>
  <tbody>
${feeRows(travelBooking, [300, 500, 750, 2000], enRow)}
  </tbody>
</table>
<p>You see the exchange rate and the total fee in your quote before you submit the request.</p>

<h2>How to Request a Hotel or Flight Payment</h2>
<ol>
  <li><strong>Create an account:</strong> <a href="/en/register">register with Zarman</a> and complete identity verification.</li>
  <li><strong>Prepare the booking:</strong> on the seller's website, take the booking as far as the payment step and copy the payment link.</li>
  <li><strong>Submit the request:</strong> start a new transfer in your dashboard, choose "Hotel &amp; flight" and enter the booking price. You see the amount in toman with the fee included. Then enter the seller's name and the payment link.</li>
  <li><strong>Pay Zarman:</strong> once the request is approved, transfer the amount to the account shown in your dashboard so that we can pay for the booking.</li>
</ol>

<h2>What Should You Check First?</h2>
<p>Hotel and flight prices can change before the payment is made. Read how long the price is held and the cancellation terms on the seller's website, and tell our team about any deadline. Enter each traveller's name exactly as it appears in their passport. If the website shows the price in a currency other than Australian dollars, confirm the final amount with our team before you submit the request.</p>

<h2>Related Guides</h2>
<ul>
  <li><a href="/en/rates">Today's AUD to toman rate</a></li>
  <li><a href="/en/blog/send-money-iran-to-australia">Send money from Iran to Australia: toman to AUD</a></li>
  <li><a href="/en/services/payment-refund">Refunds of tuition, accommodation and insurance</a></li>
</ul>
`,
  },
  {
    slug: "payment-refund",
    locale: "en",
    title: "Tuition, Accommodation & Insurance Refunds",
    metaTitle: "Tuition, Housing & OSHC Refunds to Iran",
    metaDescription: `Has your university, dormitory or insurer approved a refund? Zarman receives it and pays it to your account in Iran. The fee is ${en(refund.percent)}%, up to AUD ${en(refund.maxAud)}.`,
    h1: "Refunds of Tuition, Accommodation and Insurance",
    description:
      `If a university, dormitory, insurer or other institution returns money you paid through Zarman, we receive it and pay it to your account in toman. The refund fee is ${en(refund.percent)}% of the amount, up to AUD ${en(refund.maxAud)}.`,
    bodyHtml: `
<h2>Who Is This Service For?</h2>
<p>If you paid an institution through Zarman and it has agreed to refund you, you can leave receiving and transferring that money to us.</p>

<h2>Which Refunds Do We Handle?</h2>
<ul>
  <li><strong>University or institution fees:</strong> tuition, deposits and enrolment fees.</li>
  <li><strong>Dormitories and student accommodation:</strong> advance payments and bonds that the provider returns.</li>
  <li><strong>OSHC student health cover:</strong> premium that the insurer returns after your policy is cancelled or changed.</li>
</ul>

<h2>How Much Is the Refund Fee?</h2>
<p>The fee is ${en(refund.percent)}% of the refunded amount and never more than AUD ${en(refund.maxAud)}. You pay it instead of the ordinary transfer fee, and we take it from the refund itself.</p>
<table>
  <thead>
    <tr><th>Refund amount</th><th>Refund fee</th></tr>
  </thead>
  <tbody>
${feeRows(refund, [200, 1000, 2000, 10000], enRow)}
  </tbody>
</table>

<h2>How to Request a Refund Transfer</h2>
<ol>
  <li><strong>Get the institution's approval:</strong> ask the university, dormitory or insurer to confirm the refund and its amount in writing.</li>
  <li><strong>Talk to our team:</strong> contact us before the institution sends the money, so that it is returned to the right account.</li>
  <li><strong>Submit the request:</strong> start a new transfer in your dashboard, choose "Refund", select the payment that is coming back from the list of your earlier payments, and enter the amount.</li>
  <li><strong>Receive your money:</strong> you do not pay anything. Once the institution's money reaches Zarman, we take off the fee and pay the rest to your recipient's account in toman.</li>
</ol>
<p>What is left after the fee is converted at our AUD buying rate at the time you submit the request, and that rate does not change afterwards. You see the rate and the final amount in your quote before you submit.</p>

<h2>When Does an Australian Institution Refund Tuition?</h2>
<p>The institution decides on the refund and its amount, based on Australian law and your written agreement. If your student visa is refused before the course starts, the institution must refund the course fees, less ${en(5)}% of the fees or AUD ${en(500)}, whichever is lower. In that case it has four weeks from the date of the default to pay. If you withdraw for another reason, the refund follows your written agreement with the institution, and the four weeks start when it receives your written claim.</p>
<p>Sources: <a href="https://www.education.gov.au/tps/international-students" target="_blank" rel="noopener noreferrer">Australian Department of Education</a>, <a href="https://ombudsman.gov.au/__data/assets/pdf_file/0037/298909/OSO-international-students-Fairness-of-refund-terms-A2260711.pdf" target="_blank" rel="noopener noreferrer">Overseas Students Ombudsman</a>.</p>

<h2>What Should You Prepare?</h2>
<p>Keep the letter or email that confirms the refund, its amount and its date, the receipt of your earlier payment, and the code of your Zarman transaction. Our team may ask for other documents depending on the payment.</p>

<h2>Related Guides</h2>
<ul>
  <li><a href="/en/services/student-remittance">Student payments in Australia</a></li>
  <li><a href="/en/rates">Today's AUD to toman rate</a></li>
  <li><a href="/en/blog/send-money-australia-to-iran">Send money from Australia to Iran</a></li>
</ul>
`,
  },

  // ──────────────────────────── PERSIAN ────────────────────────────────────
  {
    slug: "student-remittance",
    locale: "fa",
    title: "تسهیلات ارزی دانشجویی",
    metaTitle: "حواله ارزی دانشجویی استرالیا | شهریه، OSHC و ویزا",
    metaDescription: "حواله ارزی دانشجویی از ایران به استرالیا: پرداخت شهریه دانشگاه، بیمه OSHC، هزینه ویزا و اجاره با واریز تومان. نرخ، کارمزد و مدارک لازم را قبل از پرداخت ببینید.",
    h1: "تسهیلات ارزی برای دانشجویان مهاجر به استرالیا",
    description:
      "برای پرداخت شهریه، هزینه ویزا، اقامت و بیمه OSHC در استرالیا درخواست دهید. امکان انجام پرداخت، نرخ پیشنهادی و کارمزد احتمالی را با تیم زرمان تأیید کنید.",
    bodyHtml: `
<h2>این سرویس برای چه کسانی مناسب است؟</h2>
<p>دانشجویان ایرانی در استرالیا یا خانواده‌هایی که از ایران هزینه‌های تحصیلی فرزندشان را تأمین می‌کنند و به پرداخت منظم به دلار استرالیا نیاز دارند.</p>

<h2>چه پرداخت‌هایی پوشش داده می‌شود؟</h2>
<ul>
  <li><strong>شهریه دانشگاه</strong> — بررسی مؤسسه آموزشی و روش پرداخت مورد پذیرش آن</li>
  <li><strong>بیمه OSHC</strong> — بررسی پوشش بیمه موردنیاز برای ویزای شما</li>
  <li><strong>هزینه ویزای دانشجویی</strong> — پرداخت به وزارت کشور استرالیا</li>
  <li><strong>هزینه اقامت و زندگی</strong> — ودیعه اجاره، قبوض و هزینه‌های جاری</li>
  <li><strong>آزمون‌های زبان</strong> — IELTS، PTE، TOEFL</li>
</ul>

<h2>چرا زرمان برای پرداخت‌های دانشجویی؟</h2>
<p>پرداخت‌های دانشجویی اغلب مهلت‌های سختی دارند. پیش از حواله، مهلت و اطلاعات پرداخت را به تیم ما ارائه کنید تا زمان مورد انتظار پردازش و مدارک موردنیاز مشخص شود.</p>

<h2>چگونه درخواست پرداخت دانشجویی ثبت کنم؟</h2>
<ol>
  <li><strong>ساخت حساب:</strong> در زرمان <a href="/fa/register">ثبت‌نام رایگان</a> کنید و احراز هویت را کامل کنید.</li>
  <li><strong>تکمیل پروفایل:</strong> اطلاعات پروفایل خود را، از جمله نشانی، کامل وارد کنید.</li>
  <li><strong>ثبت درخواست:</strong> درخواست تراکنش را ثبت کنید و فاکتور یا لینک پرداخت دانشگاه را همراه با مهلت پرداخت بفرستید.</li>
  <li><strong>تأیید جزئیات:</strong> پیش از واریز، نرخ، کارمزد احتمالی و زمان تقریبی تسویه را با تیم زرمان تأیید کنید.</li>
</ol>

<h2>چه مدارکی آماده کنم؟</h2>
<p>اگر شهریه می‌پردازید، فاکتور یا نامه پذیرش دانشگاه را که مبلغ، گیرنده و مهلت پرداخت در آن آمده است آماده کنید. برای بیمه OSHC یا ودیعه اجاره هم صورت‌حساب شرکت بیمه یا مشخصات قرارداد اجاره را آماده داشته باشید. ممکن است تیم ما بسته به نوع پرداخت، مدارک دیگری هم بخواهد.</p>

<h2>راهنماهای مرتبط</h2>
<ul>
  <li><a href="/fa/rates">قیمت دلار استرالیا به تومان امروز</a></li>
  <li><a href="/fa/blog/enteghal-pool-az-iran-be-australia">انتقال پول از ایران به استرالیا؛ تومان به دلار</a></li>
  <li><a href="/fa/blog/rahnamaye-nerkh-aud-irt">نرخ دلار استرالیا به تومان؛ راهنمای مقایسه هزینه حواله</a></li>
  <li><a href="/fa/blog/hazineh-viza-australia-2026">هزینه ویزای استرالیا در ۲۰۲۶؛ ارقام تازه هر ویزا</a></li>
  <li><a href="/fa/blog/ejareh-khaneh-va-vadieh-dar-australia">اجاره خانه در استرالیا؛ ودیعه و هزینه شروع قرارداد</a></li>
</ul>
`,
  },
  {
    slug: "healthcare-professional-payments",
    locale: "fa",
    title: "پرداخت‌های کادر درمان",
    metaTitle: "پرداخت هزینه آزمون و رجیستری پزشکی در استرالیا | صرافی زرمان",
    metaDescription: "درخواست پرداخت هزینه آزمون و رجیستری کادر درمان در استرالیا از ایران؛ بررسی گیرنده، واحد ارز، روش پرداخت، کارمزد و زمان تسویه با زرمان.",
    h1: "پرداخت هزینه‌های رجیستری و آزمون‌های پزشکی در استرالیا",
    description:
      "برای پرداخت هزینه آزمون‌ها و رجیستری کادر درمان از جمله AMC، PESCI، OET و Ahpra درخواست دهید. واحد ارز و روش پرداخت قابل قبول به سازمان مربوطه بستگی دارد.",
    bodyHtml: `
<h2>این سرویس برای چه کسانی است؟</h2>
<p>پزشکان، دندان‌پزشکان، پرستاران، داروسازان و سایر متخصصان بهداشت ایرانی که در مسیر ثبت‌نام در سازمان‌های حرفه‌ای استرالیا هستند.</p>

<h2>هزینه‌های آزمون و ثبت‌نامی که پوشش می‌دهیم</h2>
<ul>
  <li><strong>AMC</strong> — هزینه آزمون MCQ و بالینی شورای پزشکی استرالیا</li>
  <li><strong>PESCI</strong> — مصاحبه بالینی ساختاریافته پیش از استخدام</li>
  <li><strong>ADC</strong> — آزمون دندان‌پزشکی استرالیا</li>
  <li><strong>NCLEX / OSCE</strong> — آزمون‌های رجیستری پرستاری</li>
  <li><strong>OET</strong> — آزمون زبان انگلیسی اختصاصی بهداشت</li>
  <li><strong>AHPRA</strong> — هزینه ثبت‌نام در آژانس تنظیم مقررات متخصصان سلامت استرالیا</li>
</ul>

<h2>چرا زمان‌بندی مهم است؟</h2>
<p>بسیاری از ثبت‌نام‌های آزمون پزشکی مهلت‌های سختی دارند. مهلت رسمی ثبت‌نام، فاکتور و روش‌های پرداخت را با تیم ما در میان بگذارید. پیش از اتکا به حواله برای رزرو آزمون، امکان پرداخت و زمان مورد انتظار تسویه را تأیید کنید.</p>

<h2>چگونه درخواست پرداخت آزمون یا رجیستری ثبت کنم؟</h2>
<ol>
  <li><strong>ساخت حساب:</strong> در زرمان <a href="/fa/register">حساب کاربری بسازید</a> و احراز هویت را کامل کنید.</li>
  <li><strong>تکمیل پروفایل:</strong> اطلاعات پروفایل خود را، از جمله نشانی، کامل وارد کنید.</li>
  <li><strong>ثبت درخواست:</strong> درخواست تراکنش را ثبت کنید و لینک پرداخت یا فاکتوری را که سازمان آزمون یا رجیستری صادر کرده است بفرستید.</li>
  <li><strong>تأیید جزئیات:</strong> شرایط پرداخت، نرخ، کارمزد احتمالی و زمان تقریبی تسویه را با تیم زرمان تأیید کنید.</li>
</ol>

<h2>پیش از پرداخت چه چیزهایی را بررسی کنم؟</h2>
<p>مشخصات گیرنده و مبلغ را فقط از سایت یا فاکتور رسمی سازمان آزمون یا رجیستری بردارید. واحد ارز فاکتور، مبلغ دقیق و مهلت رزرو آزمون را بررسی کنید و هر سه را هنگام ثبت درخواست برای تیم ما بفرستید.</p>

<h2>راهنماهای مرتبط</h2>
<ul>
  <li><a href="/fa/rates">قیمت دلار استرالیا به تومان امروز</a></li>
  <li><a href="/fa/blog/enteghal-pool-az-iran-be-australia">انتقال پول از ایران به استرالیا؛ تومان به دلار</a></li>
</ul>
`,
  },
  {
    slug: "capital-and-asset-transfer",
    locale: "fa",
    title: "انتقال سرمایه و دارایی",
    metaTitle: "انتقال سرمایه از ایران به استرالیا | فروش ملک | صرافی زرمان",
    metaDescription: "درخواست انتقال مبالغ بزرگ، عواید فروش ملک، ارث و سرمایه شخصی بین ایران و استرالیا؛ بررسی امکان حواله، مدارک و نرخ شخصی‌سازی‌شده.",
    h1: "انتقال امن سرمایه و دارایی‌های خانوادگی بین ایران و استرالیا",
    description:
      "برای انتقال سرمایه شخصی، عواید فروش ملک یا دارایی خانوادگی بین ایران و استرالیا با ما گفت‌وگو کنید. امکان حواله، مدارک و زمان تسویه با توجه به شرایط شما بررسی می‌شود.",
    bodyHtml: `
<h2>چه زمانی به این سرویس نیاز دارید؟</h2>
<p>انتقال سرمایه‌های بزرگ در موقعیت‌های مختلف مطرح می‌شود: فروش ملک در ایران یا استرالیا، دریافت ارث خانوادگی، انتقال پس‌انداز هنگام مهاجرت، یا تجمیع دارایی‌های خانوادگی.</p>

<h2>نرخ ویژه برای مبالغ بالا</h2>
<p>مبلغ، هدف حواله، منشأ وجه و گیرنده را با تیم ما در میان بگذارید. مدارک موردنیاز برای ارزیابی درخواست مشخص می‌شود و در صورت امکان انجام حواله، پیشنهاد نرخ ارائه خواهد شد.</p>

<h2>مستندات و انطباق قانونی</h2>
<p>بسته به تراکنش، ممکن است اطلاعات منشأ وجه، مدارک فروش یا ارث و مشخصات گیرنده درخواست شود. بررسی‌ها و مدارک موردنیاز برای هر درخواست تعیین می‌شود.</p>

<h2>برای بررسی درخواست چه اطلاعاتی لازم است؟</h2>
<ul>
  <li><strong>مبلغ و جهت حواله:</strong> چه مبلغی را می‌خواهید منتقل کنید و حواله از ایران به استرالیاست یا از استرالیا به ایران</li>
  <li><strong>هدف حواله:</strong> برای نمونه فروش ملک، دریافت ارث یا انتقال پس‌انداز هنگام مهاجرت</li>
  <li><strong>منشأ وجه:</strong> مدارکی که نشان می‌دهد پول از کجا به دست آمده است</li>
  <li><strong>گیرنده:</strong> مشخصات کامل شخص یا حسابی که وجه را دریافت می‌کند</li>
</ul>

<h2>شروع انتقال سرمایه</h2>
<p><a href="/fa/register">ثبت‌نام</a> کنید و احراز هویت را تکمیل نمایید، سپس از طریق واتساپ با تیم ما تماس بگیرید تا نرخ شخصی‌سازی‌شده دریافت کنید.</p>

<h2>راهنماهای مرتبط</h2>
<ul>
  <li><a href="/fa/blog/enteghal-pool-az-iran-be-australia">انتقال پول از ایران به استرالیا؛ تومان به دلار</a></li>
  <li><a href="/fa/blog/havaleh-az-australia-be-iran">انتقال پول از استرالیا به ایران؛ مراحل و زمان حواله</a></li>
  <li><a href="/fa/blog/karmozd-va-saghf-enteghal-pool">کارمزد و سقف انتقال پول از استرالیا به ایران</a></li>
  <li><a href="/fa/blog/enteghal-ers-va-pool-melk-be-australia">انتقال ارث و پول فروش ملک از ایران به استرالیا</a></li>
</ul>
`,
  },
  {
    slug: "business-payment-infrastructure",
    locale: "fa",
    title: "زیرساخت پرداخت‌های تجاری",
    metaTitle: "پرداخت‌های تجاری بین ایران و استرالیا | سیستم آفست | صرافی زرمان",
    metaDescription: "بررسی پرداخت‌های تجاری بین ایران و استرالیا با زرمان؛ گفت‌وگو درباره امکان انجام تراکنش، مدارک کسب‌وکار، هزینه‌ها و شرایط تسویه.",
    h1: "زیرساخت پرداخت‌های تجاری و سیستم آفست تسویه",
    description:
      "درباره پرداخت‌های تجاری و شرایط تسویه بین ایران و استرالیا با تیم ما گفت‌وگو کنید. پشتیبانی از پرداخت به طرف‌ها، هدف، مدارک و شرایط تراکنش بستگی دارد.",
    bodyHtml: `
<h2>سیستم آفست تسویه چیست؟</h2>
<p>آفست به تطبیق تعهدات پرداخت در جهت‌های مخالف گفته می‌شود. این روش نیاز به بررسی طرف‌ها، هدف و محدودیت‌های قابل‌اعمال را برطرف نمی‌کند. برای بررسی روش تسویه قابل پشتیبانی برای پرداخت کسب‌وکارتان با تیم ما تماس بگیرید.</p>

<h2>موارد استفاده</h2>
<ul>
  <li><strong>پرداخت‌های واردات و صادرات</strong> — تسویه فاکتور بین شرکای تجاری ایرانی و استرالیایی</li>
  <li><strong>قراردادهای خدماتی</strong> — پرداخت به پیمانکاران یا تأمین‌کنندگان ایرانی از حساب‌های استرالیایی</li>
  <li><strong>حقوق و دستمزد</strong> — پرداخت حقوق کارمندان در هر دو کشور</li>
  <li><strong>مدیریت نقدینگی</strong> — مدیریت پوزیشن‌های خزانه در دو بازار</li>
</ul>

<h2>ورود مشتریان سازمانی</h2>
<p>برای پذیرش مشتری تجاری ممکن است اطلاعات ثبت شرکت، مالکان و کنترل‌کنندگان، فاکتورها و هدف پرداخت‌ها درخواست شود. تیم ما بررسی‌های لازم برای شرایط شما را توضیح می‌دهد. <a href="/fa/register">کسب‌وکار خود را ثبت</a> کنید یا برای بحث درباره نیازهای خاص با ما تماس بگیرید.</p>

<h2>راهنماهای مرتبط</h2>
<ul>
  <li><a href="/fa/blog/karmozd-va-saghf-enteghal-pool">کارمزد و سقف انتقال پول از استرالیا به ایران</a></li>
  <li><a href="/fa/rates">قیمت دلار استرالیا به تومان امروز</a></li>
</ul>
`,
  },
  {
    slug: "hotel-and-flight-booking",
    locale: "fa",
    title: "رزرو هتل و پرواز",
    metaTitle: "پرداخت هزینه رزرو هتل و بلیت پرواز از ایران | صرافی زرمان",
    metaDescription: `اگر می‌خواهید هتل یا پروازی را از سایت خارجی رزرو کنید، لینک پرداخت را بفرستید تا هزینه را به دلار استرالیا بپردازیم. کارمزد رزرو ${fa(travelBooking.percent)} درصد و حداکثر ${fa(travelBooking.maxAud)} دلار است.`,
    h1: "پرداخت هزینهٔ رزرو هتل و بلیت پرواز",
    description:
      `اگر می‌خواهید هتل یا پروازی را از سایت خارجی رزرو کنید، لینک پرداخت آن را برای زرمان بفرستید تا هزینه را به دلار استرالیا بپردازیم. کارمزد رزرو ${fa(travelBooking.percent)} درصد مبلغ و حداکثر ${fa(travelBooking.maxAud)} دلار است.`,
    bodyHtml: `
<h2>این خدمت برای چه کسانی است؟</h2>
<p>اگر در ایران زندگی می‌کنید و کارت بانکی بین‌المللی ندارید، یا می‌خواهید هزینهٔ سفر یکی از اعضای خانواده را بپردازید، می‌توانید پرداخت هتل و پرواز را به زرمان بسپارید.</p>

<h2>چه پرداخت‌هایی را انجام می‌دهیم؟</h2>
<ul>
  <li><strong>هتل و اقامتگاه:</strong> از سایت خود هتل یا سایت رزروی که به شما لینک پرداخت می‌دهد.</li>
  <li><strong>بلیت هواپیما:</strong> از سایت شرکت هواپیمایی یا آژانس مسافرتی.</li>
</ul>

<h2>کارمزد رزرو هتل و پرواز چقدر است؟</h2>
<p>کارمزد رزرو ${fa(travelBooking.percent)} درصد مبلغ است و از ${fa(travelBooking.maxAud)} دلار بیشتر نمی‌شود. این کارمزد به کارمزد معمول انتقال اضافه می‌شود: اگر مبلغ کمتر از {{feeThreshold}} دلار باشد، کارمزد انتقال {{appliedFee}} دلار است و برای مبلغ‌های بالاتر کارمزد انتقال نمی‌پردازید. جمع این دو کارمزد از ${fa(travelBooking.maxTotalAud)} دلار بیشتر نمی‌شود.</p>
<table>
  <thead>
    <tr><th>مبلغ رزرو</th><th>کارمزد رزرو</th></tr>
  </thead>
  <tbody>
${feeRows(travelBooking, [300, 500, 750, 2000], faRow)}
  </tbody>
</table>
<p>نرخ تبدیل و مجموع کارمزد را پیش از ثبت درخواست در پیش‌فاکتور می‌بینید.</p>

<h2>چگونه درخواست پرداخت هتل یا پرواز ثبت کنم؟</h2>
<ol>
  <li><strong>ساخت حساب:</strong> در زرمان <a href="/fa/register">ثبت‌نام</a> کنید و احراز هویت را کامل کنید.</li>
  <li><strong>آماده‌کردن رزرو:</strong> رزرو را در سایت فروشنده تا مرحلهٔ پرداخت پیش ببرید و لینک پرداخت را کپی کنید.</li>
  <li><strong>ثبت درخواست:</strong> در داشبورد یک انتقال جدید بسازید، گزینهٔ «هتل و پرواز» را انتخاب کنید و قیمت رزرو را بنویسید. مبلغ تومانی را همراه با کارمزد همان‌جا می‌بینید. سپس نام فروشنده و لینک پرداخت را وارد کنید.</li>
  <li><strong>واریز وجه:</strong> پس از تأیید درخواست، مبلغ را به حسابی که در داشبورد می‌بینید واریز کنید تا هزینهٔ رزرو را بپردازیم.</li>
</ol>

<h2>پیش از ثبت درخواست چه چیزهایی را بررسی کنم؟</h2>
<p>قیمت هتل و پرواز ممکن است تا زمان پرداخت تغییر کند. بهتر است مدت اعتبار قیمت و شرایط لغو رزرو را در سایت فروشنده بخوانید و مهلت پرداخت را به تیم ما بگویید. نام هر مسافر را دقیقاً مطابق گذرنامه وارد کنید. اگر سایت رزرو قیمت را با ارزی غیر از دلار استرالیا نشان می‌دهد، پیش از ثبت درخواست مبلغ نهایی را با تیم زرمان تأیید کنید.</p>

<h2>راهنماهای مرتبط</h2>
<ul>
  <li><a href="/fa/rates">قیمت دلار استرالیا به تومان امروز</a></li>
  <li><a href="/fa/blog/enteghal-pool-az-iran-be-australia">انتقال پول از ایران به استرالیا؛ تومان به دلار</a></li>
  <li><a href="/fa/blog/hazineh-viza-australia-2026">هزینه ویزای استرالیا در ۲۰۲۶؛ ارقام تازه هر ویزا</a></li>
  <li><a href="/fa/services/payment-refund">بازپرداخت شهریه، خوابگاه و بیمه</a></li>
</ul>
`,
  },
  {
    slug: "payment-refund",
    locale: "fa",
    title: "بازپرداخت شهریه، خوابگاه و بیمه",
    metaTitle: "ریفاند شهریه دانشگاه، خوابگاه و بیمه استرالیا | صرافی زرمان",
    metaDescription: `اگر دانشگاه، خوابگاه یا شرکت بیمه با ریفاند شما موافقت کرده است، زرمان مبلغ را دریافت و به حساب شما در ایران واریز می‌کند. کارمزد ${fa(refund.percent)} درصد و حداکثر ${fa(refund.maxAud)} دلار است.`,
    h1: "بازپرداخت (ریفاند) شهریه، خوابگاه و بیمه",
    description:
      `اگر دانشگاه، خوابگاه، شرکت بیمه یا مؤسسهٔ دیگری مبلغی را که از طریق زرمان پرداخت کرده‌اید برمی‌گرداند، ما آن را دریافت می‌کنیم و به تومان به حساب شما واریز می‌کنیم. کارمزد بازپرداخت ${fa(refund.percent)} درصد مبلغ و حداکثر ${fa(refund.maxAud)} دلار است.`,
    bodyHtml: `
<h2>این خدمت برای چه کسانی است؟</h2>
<p>اگر هزینه‌ای را از طریق زرمان پرداخت کرده‌اید و مؤسسه با بازپرداخت آن موافقت کرده است، می‌توانید دریافت و انتقال این مبلغ را به ما بسپارید.</p>

<h2>بازپرداخت کدام هزینه‌ها را انجام می‌دهیم؟</h2>
<ul>
  <li><strong>دانشگاه یا مؤسسهٔ آموزشی:</strong> شهریه، پیش‌پرداخت و هزینهٔ ثبت‌نام.</li>
  <li><strong>خوابگاه و اقامتگاه دانشجویی:</strong> پیش‌پرداخت یا ودیعه‌ای که خوابگاه برمی‌گرداند.</li>
  <li><strong>بیمهٔ دانشجویی OSHC:</strong> بخشی از حق بیمه که شرکت بیمه پس از لغو یا تغییر بیمه‌نامه برمی‌گرداند.</li>
</ul>

<h2>کارمزد بازپرداخت چقدر است؟</h2>
<p>کارمزد بازپرداخت ${fa(refund.percent)} درصد مبلغ است و از ${fa(refund.maxAud)} دلار بیشتر نمی‌شود. این کارمزد را به‌جای کارمزد معمول انتقال می‌پردازید و ما آن را از همان مبلغ بازپرداخت کم می‌کنیم.</p>
<table>
  <thead>
    <tr><th>مبلغ بازپرداخت</th><th>کارمزد بازپرداخت</th></tr>
  </thead>
  <tbody>
${feeRows(refund, [200, 1000, 2000, 10000], faRow)}
  </tbody>
</table>

<h2>چگونه درخواست بازپرداخت ثبت کنم؟</h2>
<ol>
  <li><strong>موافقت مؤسسه:</strong> از دانشگاه، خوابگاه یا شرکت بیمه بخواهید بازپرداخت و مبلغ آن را کتبی تأیید کند.</li>
  <li><strong>هماهنگی با زرمان:</strong> پیش از آن‌که مؤسسه مبلغ را بفرستد با تیم ما تماس بگیرید تا وجه به حساب درست برگردد.</li>
  <li><strong>ثبت درخواست:</strong> در داشبورد یک انتقال جدید بسازید، گزینهٔ «بازپرداخت (ریفاند)» را انتخاب کنید، پرداختی را که برمی‌گردد از فهرست پرداخت‌های قبلی خود انتخاب کنید و مبلغ آن را بنویسید.</li>
  <li><strong>دریافت مبلغ:</strong> شما مبلغی واریز نمی‌کنید. پس از آن‌که وجه مؤسسه به زرمان برسد، کارمزد را کم می‌کنیم و بقیه را به تومان به حساب گیرنده واریز می‌کنیم.</li>
</ol>
<p>مبلغ پس از کسر کارمزد با نرخ خرید دلار در زمان ثبت درخواست به تومان تبدیل می‌شود و این نرخ بعد از آن تغییر نمی‌کند. نرخ و مبلغ نهایی را پیش از ثبت درخواست در پیش‌فاکتور می‌بینید.</p>

<h2>مؤسسه‌های استرالیایی در چه شرایطی شهریه را برمی‌گردانند؟</h2>
<p>تصمیم دربارهٔ بازپرداخت و مبلغ آن با خود مؤسسه است و بر اساس قوانین استرالیا و قرارداد شما گرفته می‌شود. اگر ویزای دانشجویی شما پیش از شروع دوره رد شود، مؤسسه باید شهریه را پس از کسر ${fa(5)} درصد آن یا ${fa(500)} دلار، هرکدام که کمتر باشد، برگرداند و چهار هفته برای پرداخت فرصت دارد. اگر به دلیل دیگری انصراف دهید، مبلغ بازپرداخت به قرارداد شما با مؤسسه بستگی دارد و این چهار هفته از زمانی شروع می‌شود که مؤسسه درخواست کتبی شما را دریافت کند.</p>
<p>منابع: <a href="https://www.education.gov.au/tps/international-students" target="_blank" rel="noopener noreferrer">وزارت آموزش استرالیا</a> و <a href="https://ombudsman.gov.au/__data/assets/pdf_file/0037/298909/OSO-international-students-Fairness-of-refund-terms-A2260711.pdf" target="_blank" rel="noopener noreferrer">بازرس دانشجویان بین‌المللی استرالیا</a>.</p>

<h2>چه مدارکی آماده کنم؟</h2>
<p>نامه یا ایمیل تأیید بازپرداخت را که مبلغ و تاریخ در آن آمده است، رسید پرداخت قبلی و کد تراکنش خود در زرمان را آماده کنید. ممکن است تیم ما بسته به نوع پرداخت، مدارک دیگری هم بخواهد.</p>

<h2>راهنماهای مرتبط</h2>
<ul>
  <li><a href="/fa/services/student-remittance">تسهیلات ارزی دانشجویی</a></li>
  <li><a href="/fa/rates">قیمت دلار استرالیا به تومان امروز</a></li>
  <li><a href="/fa/blog/havaleh-az-australia-be-iran">انتقال پول از استرالیا به ایران؛ مراحل حواله</a></li>
  <li><a href="/fa/blog/ejareh-khaneh-va-vadieh-dar-australia">اجاره خانه در استرالیا؛ ودیعه و هزینه شروع قرارداد</a></li>
</ul>
`,
  },
];
