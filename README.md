# AI Staff Assistant · KOMASJA

Sistem pejabat yang menyediakan 3 staf AI untuk Master (pegawai HR, Admin & IT) Koperasi Masja Kuching Berhad.

| Staf | Kerja |
|---|---|
| **Staf HR** | Memo HR, surat tawaran, surat amaran/tunjuk sebab, polisi & SOP HR, rekod cuti (Excel) |
| **Staf Admin** | Kertas kerja, minit mesyuarat, surat rasmi, laporan program, bajet (Excel), slaid (PowerPoint) |
| **Staf IT** | Laporan insiden, SOP IT, permohonan perolehan, inventori aset ICT (Excel) |

Master beri arahan melalui chat. Staf hasilkan fail **Word, PDF, PowerPoint atau Excel** yang siap dimuat turun.
Semua fail ada kepala surat dengan logo KOMASJA.

## Ciri utama

- **Log masuk Master**: satu akaun, kata laluan disimpan sebagai hash, sesi tamat selepas 12 jam, sekatan selepas 5 kali salah.
- **Chat dengan setiap staf**: sejarah perbualan disimpan. Boleh minta pindaan ("tukar tarikh", "tambah bajet"), dan staf akan jana versi baharu.
- **Dokumen rujukan**: muat naik kertas kerja lama atau templat (.docx, .pdf, .pptx, .xlsx). Staf baca dan ikut struktur serta gaya bahasa dokumen itu, kemudian kemas kini kandungan mengikut projek semasa. Rujukan boleh diberikan kepada staf tertentu atau semua staf. Boleh juga dilampirkan terus dalam chat (📎).
- **Staf "nampak" dokumen**: PDF imbasan, gambar (JPG/PNG), jadual, borang dan susun atur dibaca secara visual,
  sama seperti manusia melihat halaman. Sesuai untuk "tukar jadual dalam PDF ni ke Excel" atau "taip semula surat imbasan ni".
- **Tukar Format (tanpa AI, percuma)**: Word, Excel atau PowerPoint ke PDF, dan format lama (.doc, .xls, .ppt) ke .docx, .xlsx, .pptx.
  Hasilnya sama 100% seperti fail asal. Boleh guna di halaman **Tukar Format** atau minta staf dalam chat.
- **Arkib fail**: semua fail yang pernah dijana, boleh dicari dan dimuat turun semula.
- **Tetapan**: alamat, telefon dan e-mel untuk kepala surat, serta **arahan tetap** untuk setiap staf (cth format nombor rujukan, nama penandatangan).

## Keperluan

- Node.js 22 atau lebih baharu
- Kunci API Claude (https://platform.claude.com, menu API Keys). Bayaran ikut penggunaan.
- **LibreOffice** (percuma, https://www.libreoffice.org) untuk Tukar Format, fail format lama (.doc/.xls/.ppt),
  dan paparan visual fail Word/Excel/PowerPoint. Tanpa LibreOffice, sistem tetap berjalan tetapi fungsi ini dimatikan.
  - Windows / Mac: pasang seperti aplikasi biasa. Sistem akan cari lokasinya secara automatik.
  - Ubuntu / Debian: `sudo apt install -y libreoffice-core libreoffice-writer libreoffice-calc libreoffice-impress`
  - Jika dipasang di lokasi lain, tetapkan `SOFFICE_PATH` dalam `.env`.

## Pasang & jalankan

```bash
npm install
cp .env.example .env
```

Isi fail `.env`:

1. `ANTHROPIC_API_KEY`: kunci API Claude.
2. Kata laluan Master. Jana hash dan salin baris yang dipaparkan ke `.env`:
   ```bash
   npm run hash-password -- "kata-laluan-kau"
   ```
3. `SESSION_SECRET`: rentetan rawak. Jana dengan:
   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```

Kemudian bina dan jalankan:

```bash
npm run build
npm start
```

Buka http://localhost:3000 dan log masuk. Pergi ke **Tetapan** dan isi alamat, telefon dan e-mel koperasi untuk kepala surat.

Untuk port lain: `PORT=8080 npm start`.

### Jalan berterusan di server (pilihan)

```bash
npm install -g pm2
pm2 start npm --name staff-assistant -- start
pm2 save
```

Jika dibuka melalui domain dengan HTTPS (contohnya di belakang Nginx), tetapkan `COOKIE_SECURE=true` dalam `.env`.

## Data & backup

Semua data disimpan dalam folder `data/` (atau `DATA_DIR` jika ditetapkan):

- `staf-ai.db`: perbualan, tetapan, teks rujukan
- `rujukan/`: fail asal yang dimuat naik
- `output/`: fail yang dijana

Backup folder ini secara berkala. Folder ini tidak dimasukkan ke dalam Git.

## Model AI & kos

Lalai: `claude-opus-5-5` dengan usaha `medium`. Tukar dalam `.env`:

- `ANTHROPIC_MODEL=claude-sonnet-5-5`: kira-kira separuh harga, sesuai untuk memo dan surat biasa.
- `ANTHROPIC_EFFORT=high`: lebih teliti untuk kertas kerja panjang, tetapi lebih lambat dan mahal.

Anggaran kasar dengan Opus 5.5 (USD 4 / USD 20 bagi setiap sejuta token input / output):
satu memo lebih kurang USD 0.05–0.15, dan satu kertas kerja panjang yang ikut rujukan lebih kurang USD 0.30–0.80.
Semak penggunaan sebenar di https://platform.claude.com.

Bacaan visual (PDF/gambar) guna lebih banyak token berbanding teks, kira-kira USD 0.01–0.03 bagi setiap halaman.
Staf hanya guna paparan visual bila perlu (imbasan, jadual, borang), dan maksimum 20 halaman sekali baca.

Sistem ini menghidupkan *server-side fallback* (`fallbacks: "default"`). Jika model utama menolak sesuatu permintaan,
API cuba semula secara automatik dengan model lain.

## Had yang perlu tahu

- Staf menghasilkan **fail baharu** dengan format KOMASJA (kepala surat, Arial, jadual). Fail Word asal tidak diubah terus,
  tetapi struktur, tajuk dan gaya bahasanya diikut.
- PDF ke Word/Excel/PowerPoint ialah **bina semula** oleh staf AI (isi dan jadual disalin, susun atur asal tidak sama 100%).
  Semak nombor penting. Tukar Format tepat hanya untuk Word/Excel/PowerPoint ke PDF dan format lama ke format baharu.
- Gambar maksimum 5MB. Perbualan yang membaca terlalu banyak dokumen secara visual boleh jadi terlalu besar;
  mulakan "Arahan baharu" jika diminta.
- AI boleh tersilap. Semak setiap dokumen sebelum ditandatangani atau diedarkan.

## Struktur kod

```
src/
  app/(app)/          Halaman selepas log masuk (Pejabat, chat staf, Rujukan, Arkib, Tetapan)
  app/api/            API: login, chat (strim), perbualan, rujukan, fail, tetapan
  components/         Sidebar, Chat
  lib/agent.ts        Gelung AI: arahan sistem staf, alat (tools), strim
  lib/staff.ts        Definisi 3 staf (skop kerja, contoh arahan)
  lib/docs/           Penjana Word, PDF, PowerPoint, Excel + kepala surat
  lib/extract.ts      Baca teks daripada dokumen rujukan
  lib/visual.ts       Potong halaman PDF untuk bacaan visual
  lib/convert.ts      Tukar format melalui LibreOffice
public/logo-organisasi.png   Logo KOMASJA (lalai untuk kepala surat)
```

Untuk tambah staf baharu (contohnya Staf Kewangan), tambah entri dalam `src/lib/staff.ts` dan kunci `arahan_<id>` dalam `src/lib/settings.ts`.
