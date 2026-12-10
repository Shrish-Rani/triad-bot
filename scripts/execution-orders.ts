import { buildEntryTickets, buildNewsTicket, cents, targetLimit } from "../src/lib/execution";
import { saveTickets, supersedeTarget, executionFeed } from "../src/lib/execution";

const tickets = buildEntryTickets({
  orderId: 12,
  symbol: "LII",
  shares: 14.989351877,
  price: 368.14,
  createdAt: "2026-12-10T21:00:00.000Z",
});
const [buy, sell] = tickets;
if (buy.signalId !== "triad-entry-12" || sell.signalId !== "triad-target-12") {
  throw new Error("signal ids changed");
}
if (buy.quantity !== "14.989352" || buy.limitPrice !== "368.14" || buy.orderType !== "limit" || buy.timeInForce !== "day") {
  throw new Error(`entry ticket ${JSON.stringify(buy)}`);
}
if (sell.limitPrice !== targetLimit(368.14) || sell.limitPrice !== "386.55" || sell.timeInForce !== "gtc" || sell.dependsOn !== buy.signalId) {
  throw new Error(`target ticket ${JSON.stringify(sell)}`);
}
if (cents(10) !== "10.00") throw new Error("cents");

const news = buildNewsTicket({
  orderId: 12,
  symbol: "LII",
  shares: 14.989351877,
  createdAt: "2026-12-10T21:00:00.000Z",
});
if (news.signalId !== "triad-news-12" || news.orderType !== "market" || news.cancelSignalId !== sell.signalId) {
  throw new Error(`news ticket ${JSON.stringify(news)}`);
}

async function main() {
  await saveTickets(tickets);
  await saveTickets(tickets);
  await supersedeTarget(12);
  await saveTickets([news]);
  await saveTickets([news]);
  const feed = await executionFeed();
  const ids = [...feed.orders, ...feed.afterFill].map((ticket) => ticket.signalId).sort();
  if (ids.join(",") !== "triad-entry-12,triad-news-12") {
    throw new Error(`feed ${ids.join(",")}`);
  }
  console.log("execution tickets ok");
}

void main();
