# Zenmart: jonli savdoga chiqarish yo‘riqnomasi

Bu hujjat Zenmart’ni haqiqiy xaridorlarga ochishdan oldin nima tayyorligini, nimani siz hal qilishingiz kerakligini va kerakli buyruqlarni bir joyga yig‘adi. Buyruqlar Windows PowerShell uchun yozilgan.

## 1. Holat

**Kodda tayyor va testlangan**

- Kirish, ro‘yxatdan o‘tish, aloqa va buyurtma so‘rovlariga cheklov (4-bo‘lim).
- `GET /api/health` manzili serverning ishlayotganini tekshiradi (6-bo‘lim).
- `NODE_ENV=production` bo‘lsa, xavfli sozlamalar bilan server ishga tushmaydi (2-bo‘lim).
- Production’da yangi baza bo‘sh boshlanadi. Demo mahsulotlar va mahalliy `.data/store.json` o‘z-o‘zidan ko‘chmaydi (3-bo‘lim).
- Zaxira nusxa olish, tekshirish va tiklash buyruqlari (5-bo‘lim).
- **Tiklash mashqi** (`npm run drill`): zaxirani alohida vaqtinchalik bazaga tiklab, haqiqiy server shu ma’lumot bilan ishlashini tekshiradi (5-bo‘lim).
- `npm run admin:password` admin parolini almashtiradi (3-bo‘lim).
- Production’da demo mahsulotlar sotuvda bo‘lsa, server ishga tushishda ogohlantiradi (2-bo‘lim).
- Xatolar production’da bitta JSON qator bo‘lib yoziladi (6-bo‘lim).
- Serverga joylash fayllari: `Dockerfile`, `docker-compose.yml` (do‘kon, MongoDB va avtomatik HTTPS beruvchi Caddy), `deploy/backup.sh` (7-bo‘lim). **Docker bu yerda ishga tushirilmagan**, ularni birinchi marta aynan sizning serveringizda sinab ko‘rasiz.

**Sizdan kerak, kod bilan hal bo‘lmaydi**

- Hosting (server), domen va HTTPS (7-bo‘lim).
- MongoDB: tayyor Docker sozlamasida u do‘kon bilan bir serverda ishlaydi; Atlas ham mumkin.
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

Ogohlantirishlar (server ishlayveradi): ma’lumot mahalliy faylda, yuklash papkasi standart, cheklov o‘chirilgan, demo katalog yoqilgan, **demo mahsulotlar hozir sotuvda** (`/admin` orqali o‘chiring yoki to‘xtating), `HOST` faqat `localhost`, admin yaratilgandan keyin ham `ZENMART_ADMIN_PASSWORD` qolgan.

## 3. Test ma’lumotlarini haqiqiy savdodan ajratish

- Production uchun alohida MongoDB bazasi (yoki klaster) va alohida admin hisobi oching. Test va ishlab chiqish uchun boshqa baza (`zenmart_test`) yoki mahalliy MongoDB ishlating.
- Production’da yangi baza **bo‘sh** boshlanadi: demo mahsulotlar qo‘shilmaydi va `.data/store.json` Mongo’ga ko‘chmaydi. Mahalliy test bazasi (`NODE_ENV` berilmagan) birinchi ulanishda `.data/store.json` ni ko‘chirishda davom etadi.
- `.data` papkasini serverga ko‘chirmang. U Git’da yo‘q, shunday qolsin.
- Admin paroli birinchi kirishda bazaga yoziladi. Shundan keyin `ZENMART_ADMIN_PASSWORD` ishlatilmaydi, uni muhitdan olib tashlang.
- Admin parolini keyin almashtirish: `npm run admin:password -- --email <admin emaili>` (yangi parolni ikki marta yashirin so‘raydi, kamida 12 belgi; Docker’da: `docker compose exec app npm run admin:password -- --email <admin emaili>`). Almashtirilgach admin hamma joyda qayta kiradi.
- **Test zaxirasini productionga tiklamang.** Zaxira bilan test mijozlari, sinov buyurtmalari va test admini ham o‘tadi. Production zaxirasini faqat productiondan oling. Mashq (`npm run drill`) esa production bazasiga hech narsa yozmaydi, u faqat vaqtinchalik kolleksiyalarda ishlaydi.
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

### Tiklash mashqi (ishga tushirishdan oldin, keyin ham vaqti-vaqti bilan)

Zaxira ishlashini faqat tiklab ko‘rib bilish mumkin. `npm run drill` shuni haqiqiy bazadan boshlab, avtomatik qiladi. Haqiqiy bazani **faqat o‘qiydi**: yozish MongoDB’dagi vaqtinchalik `zenmart_drill_...` kolleksiyalariga (fayl omborida vaqtinchalik papkaga) bo‘ladi va oxirida o‘chiriladi. Qadamlar:

1. Haqiqiy bazani o‘qiydi va undan zaxira oladi (zaxira `backups/` da qoladi).
2. Zaxirani nazorat yig‘indilari bo‘yicha tekshiradi.
3. Uni alohida vaqtinchalik bazaga tiklaydi va ma’lumotlar hamda rasmlarni zaxira bilan solishtiradi.
4. Haqiqiy `server.mjs` ni shu tiklangan bazada ishga tushirib, `/api/health`ni, mahsulotlar ro‘yxatini va har bir rasmni HTTP orqali tekshiradi.
5. Bir vaqtda 10 ta yozuv yozib, birortasi yo‘qolmasligini va har biri aynan bir marta saqlanishini tekshiradi.
6. To‘la bazani almashtirishni (`--force`) mashq qiladi: `--force`siz rad etilishini va oldingi ma’lumot xavfsizlik zaxirasiga tushishini tekshiradi.
7. Production rejimidagi yangi baza bo‘sh boshlanishini va mahalliy test ma’lumot faylini o‘qimasligini tekshiradi.

Qanday ishga tushiriladi:

- Windows: loyiha papkasidagi `restore-drill.cmd` faylini ikki marta bosing. U kerak bo‘lsa mahalliy MongoDB’ni ham ishga tushiradi.
- Boshqa joyda: `npm run drill`. Serverda Docker bilan: `docker compose exec app npm run drill -- --out /data/backups`.

Natija `backups/drill-<sana>.txt` hisobotida. Unda ulanish manzili va parol **yo‘q**, shuning uchun uni ko‘rsatish xavfsiz. Oxirgi qator `RESULT: PASSED` bo‘lishi kerak. `FAIL` qatori qaysi qadam va nima uchun to‘xtaganini aytadi, undan keyingi qadamlar `SKIP` bo‘ladi. `WARNING` qatori, masalan, mahsulotda ko‘rsatilgan, lekin yuklash papkasida yo‘q rasmni bildiradi.

Eslatmalar:

- Mashq har safar yangi zaxira qoldiradi. Eskilarini `backups/` dan o‘chirib turing.
- `npm run drill -- --no-http` serverni ishga tushirmaydigan qisqa variant.
- Mashq bazaga ulanish uchun `.env` dagi sozlamani ishlatadi, xuddi server kabi. Ulanib bo‘lmasa, hisobot sababini (parolsiz) yozadi.

Falokatdan keyin tiklash: bo‘sh baza ulang, `npm run restore -- <papka>` ni bajaring, serverni ishga tushiring, so‘ng `npm run drill` bilan tekshiring. Docker serverda bu 7-bo‘limdagi tartib bilan bajariladi.

## 6. Kuzatuv va xatolar

- `GET /api/health` ma’lumot ombori o‘qilsa `200 {"status":"ok","storage":"mongo"}`, aks holda `503 {"status":"unavailable"}` qaytaradi. Uni uptime monitoriga ulang (`HEAD` ham ishlaydi) va 503 yoki javob kelmasa xabar oling.
- Production’da har bir xato bitta JSON qator: `{"level":"error","event":"api-request-failed",...}`. Hosting jurnalidagi ogohlantirishni `"level":"error"` so‘ziga sozlang. `"event":"rate-limited"` (warn) hujum yoki xato ulanish belgisi.
- Docker’da `app` xizmatida `HEALTHCHECK` bor: `docker compose ps` da **healthy** ko‘rinadi, buzilsa Docker jarayonni qayta ishga tushiradi (`restart: unless-stopped`).
- Telegram yoki email orqali o‘z-o‘zidan xabar yuborish hali qo‘shilmagan. Hozircha uptime monitorining (UptimeRobot kabi) o‘z xabarlaridan foydalaning. Kanalni tanlasangiz qo‘shamiz.

## 7. Serverga joylash (Docker Compose + Caddy)

Loyiha bitta oddiy serverda ishlashga tayyor: `docker-compose.yml` uchta xizmatni ishga tushiradi. **Do‘kon** (`app`), uning **MongoDB**’i (internetga ochiq emas, faqat `zenmart` bazasiga yoza oladigan alohida foydalanuvchi bilan) va **Caddy**. Caddy 80 va 443 portlarini ochadi, HTTPS sertifikatini o‘zi oladi va yangilaydi, oddiy `http` ni `https` ga yo‘naltiradi hamda `X-Forwarded-For` ni to‘g‘ri qo‘yadi (`ZENMART_TRUST_PROXY=1`). Rasmlar va zaxiralar doimiy Docker diskida (volume) turadi.

**Muhim:** bu fayllar yozilgan, ularning bir-biriga mosligi testlarda tekshirilgan, lekin Docker bu yerda yo‘q edi, shuning uchun ular hali ishga tushirib ko‘rilmagan. Birinchi ishga tushirishda xato chiqsa, `docker compose logs` natijasini yuboring.

### Nima kerak

- Server (VPS): Ubuntu 22.04 yoki 24.04, kamida 1 GB xotira (2 GB qulayroq), Docker Engine va Docker Compose plagini o‘rnatilgan.
- Domen va uning DNS’ida serverning IP manziliga ishora qiluvchi **A yozuvi**. U **birinchi ishga tushirishdan oldin** ishlashi shart, aks holda sertifikat olinmaydi.
- Serverning xavfsizlik devorida (firewall) faqat 22 (SSH), 80 va 443 ochiq. MongoDB va do‘kon portlari tashqariga chiqarilmagan, shunday qolsin.
- Domen hali bo‘lmasa, sinov uchun server IP’sidan `203-0-113-10.sslip.io` ko‘rinishidagi nomni ishlatish mumkin (nuqtalar o‘rniga chiziqcha). Haqiqiy savdo uchun o‘z domeningizni oling.

### Birinchi ishga tushirish

```sh
cd /opt/zenmart                                  # loyiha papkasi (private repo: serverga deploy key kerak, yoki rsync bilan ko‘chiring)
cp deploy/production.env.example .env
nano .env                                        # barcha bo‘sh qiymatlarni to‘ldiring
docker compose up -d --build
docker compose ps                                # uchala xizmat Up, mongo va app "healthy" bo‘lishi kerak
curl https://<domen>/api/health                  # {"status":"ok","storage":"mongo"}
```

- `.env` dagi parollarni `openssl rand -hex 24` bilan yarating. `.env` ni Git’ga qo‘shmang (u e’tiborga olinmaydi) va faqat serverda saqlang.
- `/admin/login` ni oching va `.env` dagi `ZENMART_ADMIN_EMAIL` / `ZENMART_ADMIN_PASSWORD` bilan kiring. Shu paytda admin yaratiladi. Keyin `.env` dan `ZENMART_ADMIN_PASSWORD` qatorini o‘chiring va `docker compose up -d` ni bajaring (ogohlantirish yo‘qoladi).
- Katalog bo‘sh boshlanadi. Mahsulotlarni admin panelidan qo‘shing.
- Birinchi kirgandan keyin darhol `npm run drill`ni (yuqorida) bajaring: `docker compose exec app npm run drill -- --out /data/backups`.

### Yangilash

```sh
./deploy/backup.sh                               # avval zaxira
git pull                                         # yoki yangi fayllarni ko‘chiring
docker compose up -d --build
curl https://<domen>/api/health
```

### Zaxira (har kuni) va ikkinchi nusxa

`./deploy/backup.sh` ishlayotgan do‘kondan zaxira oladi, uni tekshiradi, serverdagi `./backups` papkasiga nusxalaydi va 14 kundan eskilarini o‘chiradi. Har kuni tunda ishlashi uchun `crontab -e` ga qo‘shing:

```
0 3 * * * cd /opt/zenmart && ./deploy/backup.sh >> /var/log/zenmart-backup.log 2>&1
```

**Bir diskdagi zaxira zaxira emas.** `./backups` papkasini ikkinchi joyga (boshqa server, bulut xotira) muntazam nusxalang, masalan `rclone` yoki `rsync` bilan. Papkada mijoz ma’lumotlari bor: uni shaxsiy saqlang.

### Falokatdan keyin tiklash (yangi server)

```sh
# 1. Yangi serverda 'Birinchi ishga tushirish' ni bajaring, so‘ng zaxira papkasini serverga ko‘chiring
docker compose cp backups/zenmart-<...> app:/data/backups/
docker compose exec -u root app chown -R node:node /data/backups
# 2. Tiklang
docker compose exec app npm run restore -- /data/backups/zenmart-<...>
# 3. Tekshiring
docker compose exec app npm run drill -- --out /data/backups
```

Tiklangach hamma qayta kiradi (sessiyalar zaxirada yo‘q), parollar o‘sha-o‘sha.

### Boshqa variantlar

- nginx ishlatsangiz, rasm yuklash uchun `client_max_body_size 30m;` qo‘ying (beshta 5 MiB rasm sig‘ishi kerak) va `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;` bo‘lsin. `ZENMART_TRUST_PROXY=1`.
- Docker’siz: Node.js, `npm ci`, `npm run build`, jarayonni qayta ishga tushiradigan vosita (systemd yoki PM2) va 2-bo‘limdagi muhit o‘zgaruvchilari. Caddy sozlamasi: `deploy/Caddyfile`, manzil `127.0.0.1:5173`.
- Hostingda rasmlar uchun doimiy disk kerak, zaxira esa rasmlar turgan serverda bajarilishi shart. Disk ko‘rinmaydigan platformalarda (ko‘p PaaS xizmatlari) rasmlar zaxirasi qiyinlashadi, shuning uchun VPS tavsiya etiladi.

## 8. Ma’lum cheklovlar

1. **Butun do‘kon MongoDB’da bitta hujjat**, hajmi 16 MiB’dan oshmasligi kerak. O‘lchovga ko‘ra bir buyurtma 0,6–0,9 KB, hisob 0,4 KB, mahsulot 0,3 KB. Amalda taxminan 15 000 ta buyurtmagacha yetadi. Zaxira hajm 8 MiB’dan oshsa ogohlantiradi. Undan keyin buyurtmalarni alohida kolleksiyaga ko‘chirish kerak bo‘ladi.
2. Rasmlar Mongo’da emas, serverning diskida. Bitta server nusxasi bilan ishlang.
3. Admin parolini almashtirish faqat buyruq bilan (`npm run admin:password`), admin panelida interfeys yo‘q.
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
- [ ] Bitta zaxira olingan, `backup:verify` o‘tgan, `npm run drill` natijasi `RESULT: PASSED`.
- [ ] Zaxira jadvali (`cron`) o‘rnatilgan va nusxalar ikkinchi joyga tushadi.
- [ ] Serverda faqat 22, 80 va 443 portlari ochiq; `docker compose ps` da hamma xizmat ishlayapti.
- [ ] Uptime monitor va xato haqida xabar kanali ulangan.

## Manbalar

- Atlas Free klasterida zaxira yo‘qligi: [Atlas backup docs](https://www.mongodb.com/docs/atlas/backup-restore-cluster/).
