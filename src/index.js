const API = (token) => `https://api.telegram.org/bot${token}`;
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const isAdmin = (env, id) => (env.ADMIN_IDS || "").split(",").map(x => x.trim()).includes(String(id));

async function tg(env, method, payload = {}) {
  const r = await fetch(`${API(env.BOT_TOKEN)}/${method}`, {
    method: "POST", headers: {"content-type":"application/json"}, body: JSON.stringify(payload)
  });
  const data = await r.json();
  if (!data.ok) console.error("Telegram API:", data);
  return data;
}
const send = (env, chat_id, text, reply_markup) => tg(env,"sendMessage",{chat_id,text,parse_mode:"HTML", ...(reply_markup ? {reply_markup} : {})});
const edit = (env, chat_id, message_id, text, reply_markup) => tg(env,"editMessageText",{chat_id,message_id,text,parse_mode:"HTML", ...(reply_markup ? {reply_markup} : {})});
const kb = (rows) => ({inline_keyboard: rows});
const home = () => kb([[{text:"🛍 Каталог",callback_data:"catalog"}],[{text:"✉️ Написать администратору",callback_data:"contact"}]]);
const adminHome = () => kb([[{text:"📦 Товары и остатки",callback_data:"admin_products"}],[{text:"🧾 Заказы",callback_data:"admin_orders"}],[{text:"➕ Добавить товар",callback_data:"admin_add"}]]);
async function products(env) { return (await env.DB.prepare("SELECT id,name,stock FROM products WHERE active=1 ORDER BY id").all()).results || []; }
async function showCatalog(env, chat, messageId) {
  const list = await products(env);
  if (!list.length) return send(env,chat,"Каталог пока пуст.",home());
  for (const p of list) {
    const available = p.stock > 0;
    const text = available ? `<b>${esc(p.name)}</b>\nОстаток: <b>${p.stock}</b>` : `<b>${esc(p.name)}</b>\n<code>━━━━━━━━━━━━</code>\n🔴 Нет в наличии`;
    const markup = available ? kb([[{text:"Заказать",callback_data:`order:${p.id}`}],[{text:"↩️ Меню",callback_data:"home"}]]) : kb([[{text:"↩️ Меню",callback_data:"home"}]]);
    await send(env,chat,text,markup);
  }
}
async function adminProducts(env, chat) {
  const list = await products(env);
  let text = "<b>📦 ТОВАРЫ / ОСТАТКИ</b>\n";
  for (const p of list) text += `\n#${p.id} ${esc(p.name)} — ${p.stock} шт.`;
  text += "\n\nКоманды: /add Название | количество\n/set ID количество\n/del ID";
  return send(env,chat,text,adminHome());
}
async function adminOrders(env, chat) {
  const list = (await env.DB.prepare("SELECT o.*,p.name FROM orders o JOIN products p ON p.id=o.product_id WHERE o.status='pending' ORDER BY o.id").all()).results || [];
  if (!list.length) return send(env,chat,"Ожидающих заказов нет.",adminHome());
  for (const o of list) await send(env,chat,`<b>Заказ #${o.id}</b>\nТовар: ${esc(o.name)}\nКоличество: ${o.quantity}\nКлиент: ${esc(o.username || o.user_id)}`,kb([[{text:"✅ Подтвердить",callback_data:`approve:${o.id}`},{text:"❌ Отклонить",callback_data:`reject:${o.id}`}]]));
}
async function handleMessage(env, msg) {
  const chat = msg.chat.id, user = msg.from, uid = String(user.id), admin = isAdmin(env,uid), text = (msg.text || "").trim();
  if (text === "/start" || text === "/menu") return send(env,chat,"<b>MALOY STOCK</b>\nДобро пожаловать! Выберите действие:",home());
  if (admin && text === "/admin") return send(env,chat,"<b>Панель администратора</b>",adminHome());
  if (admin && text.startsWith("/add ")) {
    const parts = text.slice(5).split("|").map(x=>x.trim()), name=parts[0], stock=Number(parts[1]);
    if (!name || !Number.isInteger(stock) || stock < 0) return send(env,chat,"Формат: /add Название | количество");
    await env.DB.prepare("INSERT INTO products(name,stock) VALUES(?,?)").bind(name,stock).run();
    return send(env,chat,"✅ Товар добавлен.",adminHome());
  }
  if (admin && text.startsWith("/set ")) {
    const [id,stock] = text.slice(5).trim().split(/\s+/).map(Number);
    if (!Number.isInteger(id) || !Number.isInteger(stock) || stock < 0) return send(env,chat,"Формат: /set ID количество");
    const r=await env.DB.prepare("UPDATE products SET stock=? WHERE id=? AND active=1").bind(stock,id).run();
    return send(env,chat,r.meta.changes ? "✅ Остаток обновлён." : "Товар не найден.",adminHome());
  }
  if (admin && text.startsWith("/del ")) {
    const id=Number(text.slice(5).trim());
    const r=await env.DB.prepare("UPDATE products SET active=0 WHERE id=?").bind(id).run();
    return send(env,chat,r.meta.changes ? "✅ Товар скрыт из каталога." : "Товар не найден.",adminHome());
  }
  const session = await env.DB.prepare("SELECT state FROM sessions WHERE user_id=?").bind(uid).first();
  if (session?.state === "contact") {
    await env.DB.prepare("INSERT INTO messages(user_id,username,body) VALUES(?,?,?)").bind(uid,user.username || user.first_name,text).run();
    await env.DB.prepare("DELETE FROM sessions WHERE user_id=?").bind(uid).run();
    for (const aid of (env.ADMIN_IDS || "").split(",").map(x=>x.trim()).filter(Boolean))
      await send(env,aid,`✉️ <b>Сообщение клиента</b>\nОт: ${esc(user.username ? "@"+user.username : user.first_name)} (ID ${uid})\n\n${esc(text)}`,kb([[{text:"Ответить клиенту",callback_data:`reply:${uid}`}]]));
    return send(env,chat,"Сообщение отправлено администратору.",home());
  }
  if (admin && session?.state === "reply" && session.data) {
    const target=session.data;
    await send(env,target,`✉️ <b>Ответ администратора</b>\n\n${esc(text)}`);
    await env.DB.prepare("DELETE FROM sessions WHERE user_id=?").bind(uid).run();
    return send(env,chat,"Ответ отправлен.",adminHome());
  }
  return send(env,chat,admin ? "Используйте /admin для панели." : "Выберите действие в меню.",admin ? adminHome() : home());
}
async function handleCallback(env, q) {
  const data=q.data||"", chat=q.message.chat.id, mid=q.message.message_id, uid=String(q.from.id), admin=isAdmin(env,uid);
  await tg(env,"answerCallbackQuery",{callback_query_id:q.id});
  if (data==="home") return edit(env,chat,mid,"<b>MALOY STOCK</b>\nВыберите действие:",home());
  if (data==="catalog") return showCatalog(env,chat);
  if (data==="contact") {
    await env.DB.prepare("INSERT INTO sessions(user_id,state) VALUES(?,'contact') ON CONFLICT(user_id) DO UPDATE SET state='contact',data=NULL").bind(uid).run();
    return send(env,chat,"Напишите одним сообщением, что хотите передать администратору.");
  }
  if (data.startsWith("order:")) {
    const id=Number(data.split(":")[1]), p=await env.DB.prepare("SELECT id,name,stock FROM products WHERE id=? AND active=1").bind(id).first();
    if (!p || p.stock<=0) return send(env,chat,"🔴 Сейчас товара нет в наличии.",home());
    return send(env,chat,`Заказ: <b>${esc(p.name)}</b>\nДоступно сейчас: ${p.stock}\nВыберите количество:`,kb([Array.from({length:Math.min(p.stock,10)},(_,i)=>i+1).map(n=>({text:String(n),callback_data:`qty:${id}:${n}`}))]));
  }
  if (data.startsWith("qty:")) {
    const [,pid,qty]=data.split(":").map(Number), p=await env.DB.prepare("SELECT name,stock FROM products WHERE id=? AND active=1").bind(pid).first();
    if (!p || qty<1 || qty>p.stock) return send(env,chat,"Остаток изменился. Откройте каталог ещё раз.",home());
    const user=q.from;
    const r=await env.DB.prepare("INSERT INTO orders(user_id,username,product_id,quantity,status) VALUES(?,?,?,?,'pending')").bind(uid,user.username || user.first_name,pid,qty).run();
    for (const aid of (env.ADMIN_IDS||"").split(",").map(x=>x.trim()).filter(Boolean))
      await send(env,aid,`🆕 <b>Новый заказ #${r.meta.last_row_id}</b>\n${esc(p.name)} — ${qty} шт.\nКлиент: ${esc(user.username || user.first_name)}`,kb([[{text:"✅ Подтвердить",callback_data:`approve:${r.meta.last_row_id}`},{text:"❌ Отклонить",callback_data:`reject:${r.meta.last_row_id}`}]]));
    return send(env,chat,`Заявка #${r.meta.last_row_id} отправлена администратору. Остаток пока не изменён.`,home());
  }
  if (data.startsWith("approve:") && admin) {
    const id=Number(data.split(":")[1]);
    const result=await env.DB.batch([
      env.DB.prepare("UPDATE orders SET status='processing' WHERE id=? AND status='pending' AND EXISTS (SELECT 1 FROM products p WHERE p.id=orders.product_id AND p.stock>=orders.quantity)").bind(id),
      env.DB.prepare("UPDATE products SET stock=stock-(SELECT quantity FROM orders WHERE id=?) WHERE id=(SELECT product_id FROM orders WHERE id=?) AND EXISTS (SELECT 1 FROM orders WHERE id=? AND status='processing')").bind(id,id,id),
      env.DB.prepare("UPDATE orders SET status='confirmed' WHERE id=? AND status='processing'").bind(id)
    ]);
    const ok=result[0]?.meta?.changes===1;
    const o=await env.DB.prepare("SELECT user_id,quantity FROM orders WHERE id=?").bind(id).first();
    if (ok && o) await send(env,o.user_id,`✅ Заказ #${id} подтверждён администратором. Количество: ${o.quantity}.`);
    return edit(env,chat,mid,ok ? `✅ Заказ #${id} подтверждён. Остаток списан.` : `⚠️ Заказ #${id} уже обработан или недостаточно товара. Остаток не изменён.`);
  }
  if (data.startsWith("reject:") && admin) {
    const id=Number(data.split(":")[1]), o=await env.DB.prepare("SELECT user_id FROM orders WHERE id=? AND status='pending'").bind(id).first();
    const r=await env.DB.prepare("UPDATE orders SET status='rejected' WHERE id=? AND status='pending'").bind(id).run();
    if (r.meta.changes && o) await send(env,o.user_id,`❌ Заказ #${id} отклонён администратором. Остаток не изменён.`);
    return edit(env,chat,mid,r.meta.changes ? `Заказ #${id} отклонён.` : "Заказ уже обработан.");
  }
  if (data==="admin_products" && admin) return adminProducts(env,chat);
  if (data==="admin_orders" && admin) return adminOrders(env,chat);
  if (data==="admin_add" && admin) return send(env,chat,"Добавление товара:\n/add Название | количество");
  if (data.startsWith("reply:") && admin) {
    const target=data.split(":")[1];
    await env.DB.prepare("INSERT INTO sessions(user_id,state,data) VALUES(?,'reply',?) ON CONFLICT(user_id) DO UPDATE SET state='reply',data=excluded.data").bind(uid,target).run();
    return send(env,chat,"Напишите ответ клиенту одним сообщением.");
  }
}
export default {
  async fetch(request,env) {
    if (request.method==="GET") return new Response("MALOY STOCK BOT is running",{status:200});
    if (request.method!=="POST") return new Response("Method not allowed",{status:405});
    const secret=request.headers.get("X-Telegram-Bot-Api-Secret-Token");
    if (env.WEBHOOK_SECRET && secret!==env.WEBHOOK_SECRET) return new Response("Forbidden",{status:403});
    try {
      const update=await request.json();
      if (update.message) await handleMessage(env,update.message);
      if (update.callback_query) await handleCallback(env,update.callback_query);
      return new Response("ok");
    } catch(e) { console.error(e); return new Response("error",{status:500}); }
  }
};
