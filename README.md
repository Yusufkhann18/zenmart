# Zenmart

`zenmart.fig` faylidagi desktop maket asosida qurilgan elektronika do‘koni. Xaridor sahifalari React va Vite SPA sifatida ishlaydi, Node.js esa admin sahifalarini HTML qilib yuboradi. Ikkalasi bitta manzil va sessiya tizimidan foydalanadi. Katalogda Figma faylidan olingan rasmlarga ega 40 ta boshlang‘ich mahsulot bor. Production rejimida (`NODE_ENV=production`) yangi baza bo‘sh katalog bilan boshlanadi.

## Ishga tushirish

Node.js 20.19 yoki 22.12 va undan yuqori versiya bilan ishga tushiring.

```sh
npm ci
npm run dev
```

Manzil [http://localhost:5173](http://localhost:5173).

Tayyor buildni ishga tushirish uchun quyidagilarni bajaring.

```sh
npm run build
npm start
```

## Testlar va CI

Avtomatik testlarni ishga tushirish:

```sh
npm test
```

GitHub Actions har bir push va pull request’da `npm ci`, testlar hamda `npm run build` buyruqlarini Node.js 24 bilan bajaradi. Natijani GitHub repozitoriyidagi **Actions** bo‘limida ko‘rasiz.

## Buyurtma oqimi

Katalogda qidirish, toifalar va brendlar bo‘yicha saralash, mahsulot tavsifi va rasmlari, sevimlilar hamda savat mavjud. Savat va sevimlilar brauzerda saqlanadi. Xaridni rasmiylashtirish uchun hisob oching yoki kiring.

Burak’dagi buyurtma oqimiga mos ravishda server narx va ombordagi qoldiqni tekshiradi. ₩131,800 dan arzon yangi buyurtmalar uchun yetkazish ₩6,590. Xaridor buyurtmani tasdiqlashi yoki bekor qilishi, keyin uni yakunlashi mumkin. Tasdiqlangan buyurtma uchun bir bonus ball beriladi. To‘lov yetkazib berilganda amalga oshiriladi.

Katalog va yangi buyurtmalar butun Koreya vonida (KRW) hisoblanadi. Eski katalog narxlari 2026-yil 10-dekabrdagi 1 USD = 1,318 KRW kursi bo‘yicha bir marta aylantiriladi. Avval berilgan buyurtmalarning kvitansiyalari buyurtma berilgan paytdagi valyuta va summalarni ko‘rsatadi. [Wise kursi](https://wise.com/us/currency-converter/usd-to-krw-rate/history/10-12-2026)

## Admin va ma’lumotlar

Admin paneli `/admin`, kirish sahifasi `/admin/login` manzilida. `.env.example` faylidan `.env` yarating va `ZENMART_ADMIN_EMAIL` hamda kamida sakkiz belgili `ZENMART_ADMIN_PASSWORD` qiymatlarini belgilang. Shu hisob bilan ilk kirishda admin yaratiladi. Panelda mahsulot qo‘shish, narx va qoldiqni o‘zgartirish hamda buyurtmalarni boshqarish mumkin. **Orders** bo‘limidagi **View details** havolasi buyurtma tarkibi, to‘lov summasi va yetkazish ma’lumotlarini ochadi.

Mahsulotlar bo‘limida nom va brend bo‘yicha qidirish, toifa yoki holat bo‘yicha filtrlash va ro‘yxatni sahifalab ko‘rish mumkin. Mahsulot narxi va chegirmagacha bo‘lgan narx butun vonlarda kiritiladi.

Mahsulot qo‘shish yoki tahrirlashda PNG, JPEG va WebP fayllarini yuklash yoki rasm URL’ini kiritish mumkin. Galereyada jami beshtagacha rasm bo‘ladi. Bitta yuklanadigan faylning hajmi 5 MiB gacha. Birinchi yangi rasm Shop’dagi asosiy rasmga aylanadi. Yuklangan fayllar `.data/uploads/products` papkasida saqlanadi. Papka yo‘li `ZENMART_PRODUCT_UPLOAD_DIR` orqali sozlanadi.

**Users** bo‘limida xaridorlarni qidirish, holati bo‘yicha filtrlash va **Active**, **Blocked** yoki **Deleted** holatiga o‘tkazish mumkin. Bloklash va o‘chirish xaridor sessiyalarini yopadi. Qayta faollashtirilgan xaridor yangidan kiradi.

## MongoDB

MongoDB ishlatish uchun `.env` faylidagi `MONGODB_URI` qiymatiga ulanish manzilini kiriting. `MONGODB_DB` uchun standart qiymat `zenmart`. Bu sozlama mahalliy MongoDB va MongoDB Atlas ulanishlarini qabul qiladi. [MongoDB ulanish qo‘llanmasi](https://www.mongodb.com/docs/drivers/node/current/connect/connection-targets/)

Ishlab chiqishda (`NODE_ENV=production` berilmagan bo‘lsa) Zenmart birinchi ulanishda mavjud `.data/store.json` ma’lumotlarini MongoDB’dagi `store` kolleksiyasiga ko‘chiradi. Bazada Zenmart ma’lumotlari allaqachon bo‘lsa, server ularni ishlatadi. Admin hisobi, mahsulotlar, buyurtmalar va aloqa xabarlari ham ko‘chadi. Production’da yangi baza har doim bo‘sh boshlanadi, shuning uchun test ma’lumotlari tasodifan o‘tmaydi. Ma’lumotni ataylab ko‘chirish uchun `npm run backup` va `npm run restore` ishlatiladi.

Windows’da loyiha papkasiga o‘rnatilgan mahalliy MongoDB (`.data/mongo-runtime`) kompyuter qayta yoqilganda yoki dastur yopilganda to‘xtaydi. `start-dev.cmd` faylini ikki marta bossangiz, u MongoDB ishlamayotgan bo‘lsa uni orqa fonda ishga tushiradi va keyin `npm run dev` ni boshlaydi. Faqat MongoDB’ni ishga tushirish uchun: `npm run mongo:start`. U faqat `MONGODB_URI` shu kompyuterga ishora qilganda ishlaydi va hech qachon boshqa kompyuterdagi bazaga tegmaydi. MongoDB’ni to‘xtatish uchun Task Manager’da `mongod.exe` jarayonini yoping.

`MONGODB_URI` belgilanmagan muhitda Zenmart `.data/store.json` faylidan foydalanadi. Fayl yo‘lini `ZENMART_DATA_FILE` orqali o‘zgartirish mumkin. Bitta ma’lumot fayli bilan bitta server jarayonini ishlating.

## Production va zaxira nusxa

Haqiqiy savdoga chiqarishdan oldin [ishga tushirish yo‘riqnomasini](docs/go-live.uz.md) o‘qing: sozlamalar, so‘rov cheklovlari, kuzatuv va tekshiruv ro‘yxati shu yerda.

- `NODE_ENV=production` bo‘lsa, server `ZENMART_SECURE_COOKIES=1` va `ZENMART_TRUST_PROXY` berilmaguncha ishga tushmaydi; admin hali yaratilmagan bo‘lsa, admin paroli ham kamida 12 belgi bo‘lishi shart.
- Kirish, ro‘yxatdan o‘tish, aloqa va buyurtma so‘rovlari mijoz manzili bo‘yicha cheklanadi.
- `GET /api/health` ma’lumot ombori o‘qilsa 200, aks holda 503 qaytaradi.
- `npm run backup` bazani va yuklangan rasmlarni `backups/` papkasiga saqlaydi, `npm run backup:verify -- <papka>` uni tekshiradi va sinov tiklashini bajaradi, `npm run restore -- <papka>` tiklaydi. Zaxira papkasida mijoz ma’lumotlari bor: uni shaxsiy saqlang.
- `npm run drill` (Windows’da `restore-drill.cmd`) zaxirani haqiqiy bazadan olib, uni alohida vaqtinchalik bazaga tiklaydi, haqiqiy serverni shu ma’lumot bilan ishga tushirib tekshiradi va hisobotni `backups/drill-<sana>.txt` ga yozadi. Haqiqiy bazani faqat o‘qiydi.
- `npm run admin:password -- --email <admin emaili>` mavjud admin parolini almashtiradi.
- `Dockerfile` va `docker-compose.yml` do‘kon, MongoDB va avtomatik HTTPS beruvchi Caddy’ni bitta serverda ishga tushiradi; tartib [yo‘riqnomaning 7-bo‘limida](docs/go-live.uz.md).
