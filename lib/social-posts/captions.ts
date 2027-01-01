import { DIRECTION_LABEL, inOrder, toFa, type ChannelRates, type SpecialRate } from "./images";

const line = (label: string, value: string) => `▫️ ${label}: ${value}`;

export function rateCaption(rates: ChannelRates) {
  return [
    "💵 قیمت امروز دلار استرالیا", "",
    ...inOrder(rates).map((direction) => line(DIRECTION_LABEL[direction], rates[direction].open ? `<b>${toFa(rates[direction].rate)} تومان</b>` : "موقتاً غیرفعال")),
    "", "🌐 Zarman.com.au",
  ].join("\n");
}

export function specialCaption({ direction, rate, daily }: SpecialRate) {
  return [
    "🔥 قیمت ویژهٔ دلار استرالیا", "",
    line(DIRECTION_LABEL[direction], `<b>${toFa(rate)} تومان</b>`),
    line("قیمت روز", `<s>${toFa(daily)}</s> تومان`), "",
    "💬 برای استفاده از این قیمت، در سایت درخواست ثبت کنید یا به پشتیبانی پیام بدهید.", "",
    "🌐 Zarman.com.au",
  ].join("\n");
}
