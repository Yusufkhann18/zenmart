# Zenmart: jonli savdoga chiqarish yo‘riqnomasi

Bu hujjat Zenmart’ni haqiqiy xaridorlarga ochishdan oldin nima tayyorligini, nimani siz hal qilishingiz kerakligini va kerakli buyruqlarni bir joyga yig‘adi. Buyruqlar Windows PowerShell uchun yozilgan.

## 1. Holat

**Kodda tayyor va testlangan**

- Kirish, ro‘yxatdan o‘tish, aloqa va buyurtma so‘rovlariga cheklov (4-bo‘lim).
- `GET /api/health` manzili serverning ishlayotganini tekshiradi (6-bo‘lim).
- `NODE_ENV=production` bo‘lsa, xavfli sozlamalar bilan server ishga tushmaydi (2-bo‘lim).
- Production’da yangi baza bo‘sh boshlanadi. Demo mahsulotlar va mahalliy `.data/store.json` o‘z-o‘zidan ko‘chmaydi (3-bo‘lim).
- Zaxira nusxa olish, tekshirish va tiklash buyruqlari (5-bo‘lim).
- Xatolar production’da bitta JSON qator bo‘lib yoziladi (6-bo‘lim).

**Sizdan kerak, kod bilan hal bo‘lmaydi**

- Hosting, domen va HTTPS (7-bo‘lim).
- MongoDB: Atlas yoki o‘zingizning serveringiz.
- Haqiqiy katalog, aloqa telefoni va emaili, yetkazib berish hamda qaytarish shartlari (8-bo‘lim).
- Xatolik haqida xabar yuboriladigan kanal, masalan Telegram yoki email.
- Zaxira nusxalar saqlanadigan ikkinchi joy.

## 2. Production sozlamalari

| O‘zgaruvchi | Qiymat | Izoh |
| --- | --- | --- |
| `NODE_ENV` | `production` | Quyidagi tekshiruvlarni yoqadi. |
| `HOST` | `0.0.0.0` | Konteyner va ko‘p hostinglarda shart. Proksi shu kompyuterda bo‘lsa `localhost` ham bo‘ladi. |
| `PORT` | hosting bergan port | Standart 5173. |
| `ZENMART_SECURE_COOKIES` | `1` | Sessiya cookie’si faqat HTTPS orqali ketadi. Qiymat aynan `1`. |
| `ZENMART_TRUST_PROXY` | `1` | Zenmart oldida nechta proksi turibdi: 0 bo‘lmasa, odatda 1. |
| `MONGODB_URI`, `MONGODB_DB` | Atlas manzili, `zenmart` | Faqat production uchun alohida baza va alohida foydalanuvchi. |
| `ZENMART_ADMIN_EMAIL` | production admin emaili | Test adminidan boshqa. |
| `ZENMART_ADMIN_PASSWORD` | kamida 12 belgi | Faqat birinchi kirish uchun. Keyin uni olib tashlang. |
| `ZENMART_PRODUCT_UPLOAD_DIR` | doimiy diskdagi papka | Rasmlar shu yerda saqlanadi. |

`ZENMART_RATE_LIMIT=off` va `ZENMART_SEED_DEMO=1` ni production’da kiritmang.

`NODE_ENV=production` bo‘lganda server quyidagi hollarda xato bilan to‘xtaydi:

- `ZENMART_SECURE_COOKIES` aynan `1` emas.
- `ZENMART_TRUST_PROXY` berilmagan yoki 0–10 oralig‘idagi butun son emas. Bu majburiy: proksi orqasida u berilmasa, hamma tashrif buyuruvchi bitta mijoz bo‘lib ko‘rinadi va cheklovlar hammaga birga qo‘llanadi.
- Admin hali yaratilmagan bo‘lsa va `ZENMART_ADMIN_EMAIL` noto‘g‘ri yoki `ZENMART_ADMIN_PASSWORD` 12 belgidan qisqa.

Ogohlantirishlar (server ishlayveradi): ma’lumot mahalliy faylda, yuklash papkasi standart, cheklov o‘chirilgan, demo katalog yoqilgan, `HOST` faqat `localhost`, admin yaratilgandan keyin ham `ZENMART_ADMIN_PASSWORD` qolgan.

## 3. Test ma’lumotlarini haqiqiy savdodan ajratish

- Production uchun alohida MongoDB bazasi (yoki klaster) va alohida admin hisobi oching. Test va ishlab chiqish uchun boshqa baza (`zenmart_test`) yoki mahalliy MongoDB ishlating.
- Production’da yangi baza **bo‘sh** boshlanadi: demo mahsulotlar qo‘shilmaydi va `.data/store.json` Mongo’ga ko‘chmaydi. Mahalliy test bazasi (`NODE_ENV` berilmagan) birinchi ulanishda `.data/store.json` ni ko‘chirishda davom etadi.
- `.data` papkasini serverga ko‘chirmang. U Git’da yo‘q, shunday qolsin.
- Admin paroli birinchi kirishda bazaga yoziladi. Shundan keyin `ZENMART_ADMIN_PASSWORD` ishlatilmaydi, uni muhitdan olib tashlang. Parolni almashtirish uchun hozircha interfeys yo‘q.
- Sinov buyurtmalarini faqat test muhitida bering. Production’da sinov buyurtma bergan bo‘lsangiz, uni **Orders** bo‘limida bekor qiling (ombor tiklanadi), lekin buyurtma yozuvi tarixda qoladi.

## 4. So‘rov cheklovlari

Cheklov har bir mijoz manzili bo‘yicha (IPv6 uchun `/64` bo‘yicha) hisoblanadi.

| Amal | Chegara |
| --- | --- |
| Kirish (sayt va admin formasi birga) | bir mijoz va bir email uchun 10 ta xato urinish / 15 daqiqa |
| Kirish, email’dan qat’i nazar | bir mijoz uchun 50 ta xato urinish / 15 daqiqa |
| Ro‘yxatdan o‘tish | 10 ta / soat |
| Aloqa xabari | 5 ta / soat |
| Buyurtma berish | 20 ta / soat |

Muvaffaqiyatli kirish hisoblanmaydi. Chegaradan oshganda server `429` va `Retry-After` sarlavhasi bilan javob beradi, to‘g‘ri parol ham shu vaqt ichida qabul qilinmaydi.

Bilishingiz kerak:

- Hisob xotirada saqlanadi: server qayta ishga tushsa nolga tushadi, bir nechta server nusxasi bo‘lsa har biri alohida sanaydi.
- Mijoz manzili `X-Forwarded-For` sarlavhasining oxiridan `ZENMART_TRUST_PROXY` ta qadam orqada olinadi. Qiymatni haqiqiy proksilar sonidan katta qo‘ymang, aks holda mijoz sarlavhani soxtalashtirib cheklovdan qutulishi mumkin.

## 5. Zaxira nusxa va tiklash

```powershell
npm run backup                                   # backups\zenmart-<sana>-<vaqt> papkasiga saqlaydi
npm run backup:verify -- backups\zenmart-<...>   # fayllarni tekshiradi va sinov tiklashini bajaradi
npm run restore -- backups\zenmart-<...>         # bo‘sh bazaga tiklaydi
npm run restore -- backups\zenmart-<...> --force # to‘la bazani almashtiradi (avval zaxira oladi)
```

- Zaxiraga butun baza (mahsulotlar, hisoblar, buyurtmalar, xabarlar) va barcha yuklangan rasmlar kiradi. Har bir fayl uchun SHA-256 nazorat yig‘indisi saqlanadi.
- Sessiyalar zaxiraga kirmaydi. Tiklangandan keyin hamma qayta kiradi, parollar o‘sha-o‘sha.
- Zaxira papkasida mijozlarning ismi, emaili, manzili va parol xeshlari bor. Uni shaxsiy saqlang, Git’ga qo‘shmang (`backups/` e’tiborga olinmaydi) va ikkinchi joyga, masalan shifrlangan diskka yoki bulutga nusxalang.
- Rasmlar zaxirasi **buyruq ishlayotgan kompyuterdagi** `ZENMART_PRODUCT_UPLOAD_DIR` dan olinadi. Shuning uchun zaxirani rasmlar turgan serverda bajaring. Rasm yetishmasa buyruq ogohlantiradi.
- Atlas Free (M0) klasterida Atlas’ning odatiy zaxirasi yo‘q, shuning uchun `npm run backup` majburiy. Pullik Atlas klasterlarida ham Atlas zaxirasini rasmlar zaxirasi bilan almashtirib bo‘lmaydi: rasmlar Mongo’da emas.
- Zaxirani har kuni tungi vaqtda oling. Linux’da `cron`, Windows’da Task Scheduler ishlating, masalan: `schtasks /Create /SC DAILY /ST 03:00 /TN "Zenmart zaxira" /TR "cmd /c cd /d <loyiha papkasi> && npm run backup"`.

### Tiklash mashqi (bir marta, ishga tushirishdan oldin)

Haqiqiy MongoDB’ga tiklab ko‘rish uchun alohida mashq bazasidan foydalaning. Mashq `zenmart` bazasiga tegmaydi.

```powershell
npm run backup
npm run backup:verify -- backups\zenmart-<...>

$env:MONGODB_DB = "zenmart_restore_check"
$env:ZENMART_DATA_FILE = "$env:TEMP\zenmart-restore-check\store.json"
$env:ZENMART_PRODUCT_UPLOAD_DIR = "$env:TEMP\zenmart-restore-check\uploads"
npm run restore -- backups\zenmart-<...>
npm start
```

`http://localhost:5173` da mahsulotlar, rasmlar va buyurtmalar joyida ekanini ko‘ring, admin sifatida kirib tekshiring. Tugagach serverni to‘xtating (`Ctrl+C`), mashq bazasini MongoDB Compass yoki `mongosh` orqali o‘chiring va PowerShell oynasini yoping (o‘zgaruvchilar shu oynada qoladi).

Falokatdan keyin tiklash ham shu: bo‘sh baza ulang, `npm run restore -- <papka>` ni bajaring, serverni ishga tushiring.

## 6. Kuzatuv va xatolar

- `GET /api/health` ma’lumot ombori o‘qilsa `200 {"status":"ok","storage":"mongo"}`, aks holda `503 {"status":"unavailable"}` qaytaradi. Uni uptime monitoriga ulang (`HEAD` ham ishlaydi) va 503 yoki javob kelmasa xabar oling.
- Production’da har bir xato bitta JSON qator: `{"level":"error","event":"api-request-failed",...}`. Hosting jurnalidagi ogohlantirishni `"level":"error"` so‘ziga sozlang. `"event":"rate-limited"` (warn) hujum yoki xato ulanish belgisi.
- Telegram yoki email orqali o‘z-o‘zidan xabar yuborish hali qo‘shilmagan. Kanalni tanlasangiz qo‘shamiz.

## 7. Hosting

- Rasmlar serverning diskida saqlanadi, shuning uchun doimiy disk (volume) kerak va zaxira rasmlar turgan serverda ishlashi kerak. Eng sodda variant: bitta VPS, unda Node.js, HTTPS uchun Caddy yoki nginx, doimiy disk va `cron`. Ko‘p hostinglarda cron vazifasi veb-xizmat diskini ko‘rmaydi, bunday joyda rasmlar zaxirasi qiyinlashadi.
- Jarayonni avtomatik qayta ishga tushiradigan vosita ishlating (systemd, PM2 yoki Docker `restart: always`).
- Caddy bilan HTTPS uchun butun sozlama shu (Caddy sertifikatni o‘zi oladi va `X-Forwarded-For` ni to‘g‘ri qo‘yadi, `ZENMART_TRUST_PROXY=1`):

```
shop.example.com {
    reverse_proxy 127.0.0.1:5173
}
```

- nginx ishlatsangiz, rasm yuklash uchun `client_max_body_size 30m;` qo‘ying (beshta 5 MiB rasm sig‘ishi kerak), va `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;` bo‘lsin.

## 8. Ma’lum cheklovlar

1. **Butun do‘kon MongoDB’da bitta hujjat**, hajmi 16 MiB’dan oshmasligi kerak. O‘lchovga ko‘ra bir buyurtma 0,6–0,9 KB, hisob 0,4 KB, mahsulot 0,3 KB. Amalda taxminan 15 000 ta buyurtmagacha yetadi. Zaxira hajm 8 MiB’dan oshsa ogohlantiradi. Undan keyin buyurtmalarni alohida kolleksiyaga ko‘chirish kerak bo‘ladi.
2. Rasmlar Mongo’da emas, serverning diskida. Bitta server nusxasi bilan ishlang.
3. Admin parolini almashtirish interfeysi yo‘q.
4. Buyurtma berilishi bilan ombor kamayadi (holat **PAUSE**), tasdiqlanmagan buyurtmalar omborni band qilib turadi. Suiste’mol qilsa, **Users** bo‘limidan hisobni bloklang: sessiyalari darhol yopiladi.
5. **Saytdagi namuna matnlar real emas** va kodda yozilgan:
   - Pastki qismdagi telefon `+1 123 456 7890` va `support@zenmart.com` (`src/main.jsx` va `src/Storefront.jsx`).
   - Bosh sahifadagi banner matnlari va «Starting from» narxi (`src/Storefront.jsx`), tanlangan mahsulotlar ro‘yxati `featuredIds`.
   - Yetkazib berish va qaytarish shartlari matni hozircha umumiy.
6. Bo‘sh katalogli sayt (React qismi) haqiqiy brauzerda ko‘rib chiqilmagan. Birinchi mahsulotni qo‘shishdan oldin bosh sahifa va **Shop** sahifasini oching.

## 9. Ochishdan oldin tekshiruv ro‘yxati

- [ ] `https://<domen>/api/health` javobi `{"status":"ok","storage":"mongo"}`.
- [ ] `/admin/login` HTTPS orqali ochiladi va brauzerda `zenmart_session` cookie’sida **Secure** belgisi bor.
- [ ] Admin paroli noyob, 12 belgidan uzun; `ZENMART_ADMIN_PASSWORD` muhitdan olib tashlangan.
- [ ] Katalogda demo mahsulot yo‘q, haqiqiy mahsulotlar va rasmlar kiritilgan.
- [ ] Telefon, email va banner matnlari almashtirilgan; yetkazib berish va qaytarish shartlari yozilgan.
- [ ] Bitta zaxira olingan, `backup:verify` o‘tgan, tiklash mashqi bajarilgan.
- [ ] Zaxira jadvali o‘rnatilgan va nusxalar ikkinchi joyga tushadi.
- [ ] Uptime monitor va xato haqida xabar kanali ulangan.

## Manbalar

- Atlas Free klasterida zaxira yo‘qligi: [Atlas backup docs](https://www.mongodb.com/docs/atlas/backup-restore-cluster/).
