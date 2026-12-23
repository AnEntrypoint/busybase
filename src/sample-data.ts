export interface SampleTable { name: string; rows: Record<string, unknown>[] }

const DAY = 86_400_000;
const PEOPLE: [string, string, string, string][] = [
  ["Amara Osei", "Kestrel Coffee", "Accra", "pro"], ["Bruno Lindqvist", "Northlight Studio", "Malmö", "free"],
  ["Chidi Nwosu", "Harbour Bikes", "Lagos", "team"], ["Dalia Haddad", "Fern & Folk", "Amman", "pro"],
  ["Emeka Sato", "Tidewater Books", "Osaka", "free"], ["Freya Novak", "Marrow Bakery", "Prague", "team"],
  ["Gael Moreau", "Pine Street Audio", "Lyon", "pro"], ["Hana Petrov", "Cobalt Ceramics", "Sofia", "free"],
  ["Imran Costa", "Salt Road Travel", "Porto", "pro"], ["Jaya Fischer", "Quiet Garden", "Leipzig", "free"],
  ["Kofi Andersen", "Bright Loom", "Aarhus", "team"], ["Lena Okafor", "Paper Lantern", "Abuja", "free"],
];
const ITEMS: [string, number][] = [["Starter kit", 29], ["Desk lamp", 64.5], ["Notebook, pack of 3", 18.75], ["Ceramic mug", 22], ["Tote bag", 15.9], ["Wall calendar", 24]];
const ARTICLES: [string, string, number[]][] = [
  ["Getting an order to its door", "How parcels move from the shelf to the customer.", [0.9, 0.1, 0.05]],
  ["Choosing a delivery partner", "What to ask before signing with a courier.", [0.85, 0.2, 0.1]],
  ["Writing a clear refund policy", "Short wording that customers understand.", [0.2, 0.9, 0.1]],
  ["Handling a late refund", "What to say, and when to pay.", [0.25, 0.85, 0.2]],
  ["Photographing small products", "Good light, a plain background and patience.", [0.05, 0.15, 0.95]],
];

export const sampleTables = (now = Date.now()): SampleTable[] => {
  const at = (days: number, hour = 9) => new Date(Math.floor(now / DAY) * DAY - days * DAY + hour * 3_600_000).toISOString();
  const customers = PEOPLE.map(([name, company, city, plan], i) => ({
    id: `customer-${i + 1}`, name, email: `${name.split(" ")[0].toLowerCase()}@example.com`, company, city, plan,
    active: i % 5 !== 3, tags: i % 3 === 0 ? ["wholesale"] : i % 3 === 1 ? ["newsletter", "retail"] : [], created_at: at(90 - i * 7),
  }));
  const orders = Array.from({ length: 36 }, (_, i) => {
    const [item, price] = ITEMS[(i * 5) % ITEMS.length], quantity = 1 + (i * 7) % 4;
    return {
      id: `order-${1001 + i}`, customer_id: `customer-${1 + (i * 7) % PEOPLE.length}`, item, quantity, total: Math.round(price * quantity * 100) / 100,
      status: ["paid", "shipped", "delivered", "refunded"][i % 11 === 0 ? 3 : i % 3], paid: i % 11 !== 5, created_at: at(36 - i, 8 + i % 9),
    };
  });
  const articles = ARTICLES.map(([title, body, vector], i) => ({ id: `article-${i + 1}`, title, body, vector, published: i !== 4 }));
  return [{ name: "customers", rows: customers }, { name: "orders", rows: orders }, { name: "articles", rows: articles }];
};
