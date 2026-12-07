# AI Staff Assistant · KOMASJA

Sistem pejabat yang menyediakan 3 staf AI untuk Master (pegawai HR, Admin & IT) Koperasi Masja Kuching Berhad.

| Staf | Kerja |
|---|---|
| **Staf HR** | Memo HR, surat tawaran, surat amaran/tunjuk sebab, polisi & SOP HR, rekod cuti (Excel) |
| **Staf Admin** | Kertas kerja, minit mesyuarat, surat rasmi, laporan program, bajet (Excel), slaid (PowerPoint) |
| **Staf IT** | Laporan insiden, SOP IT, permohonan perolehan, inventori aset ICT (Excel) |

Master beri arahan melalui chat. Staf hasilkan fail **Word, PDF, PowerPoint atau Excel** yang siap dimuat turun.
Dokumen baharu ada kepala surat dengan logo KOMASJA. Staf juga boleh **edit fail Word, Excel dan PowerPoint asal** Master terus, dengan format asal kekal.

## Ciri utama

- **Log masuk Master**: satu akaun, kata laluan disimpan sebagai hash, sesi tamat selepas 12 jam, sekatan selepas 5 kali salah.
- **Chat dengan setiap staf**: sejarah perbualan disimpan. Boleh minta pindaan ("tukar tarikh", "tambah bajet"), dan staf akan jana versi baharu.
- **Dokumen rujukan**: muat naik kertas kerja lama atau templat (.docx, .pdf, .pptx, .xlsx). Staf baca dan ikut struktur serta gaya bahasa dokumen itu, kemudian kemas kini kandungan mengikut projek semasa. Rujukan boleh diberikan kepada staf tertentu atau semua staf. Boleh juga dilampirkan terus dalam chat (📎).
- **Edit fail Word asal**: lampirkan templat, borang atau kertas kerja lama (.docx/.doc) dan minta staf isi atau kemas kini.
  Staf ubah teks, perenggan dan baris jadual terus dalam fail itu, jadi kepala surat, logo, font, gaya, penomboran dan jadual asal
  kekal. Hasilnya disimpan sebagai fail baharu; fail asal tidak diusik. Pindaan seterusnya ("tukar tarikh", "tambah satu baris kos")
  dibuat pada fail hasil yang sama.
- **Edit fail Excel asal**: lampirkan templat Excel (rekod cuti, bajet, inventori, borang tuntutan; .xlsx/.xls/.csv) dan minta staf isi
  atau kemas kini. Warna, sempadan, format RM/tarikh, sel bergabung, formula, format bersyarat, carta dan helaian lain kekal.
  Bila staf tambah baris sebelum baris JUMLAH, formula SUM, carta, format bersyarat dan Jadual Excel dipanjangkan automatik
  (seperti Insert Row dalam Excel), dan formula di helaian lain dikemas kini. Formula dikira semula bila fail dibuka.
- **Edit fail PowerPoint asal**: lampirkan slaid lama (.pptx/.ppt) dan minta staf kemas kini. Tema, reka bentuk, logo, gambar dan
  animasi kekal. Staf boleh tukar teks dan poin, isi atau tambah baris jadual, salin slaid (reka bentuk sama untuk kandungan baharu),
  padam atau susun semula slaid, dan kemas kini nota penceramah. Staf boleh lihat hasil slaid secara visual untuk pastikan teks muat.
- **Staf "nampak" dokumen**: PDF imbasan, gambar (JPG/PNG), jadual, borang dan susun atur dibaca secara visual,
  sama seperti manusia melihat halaman. Sesuai untuk "tukar jadual dalam PDF ni ke Excel" atau "taip semula surat imbasan ni".
- **Tukar Format (tanpa AI, percuma)**: boleh guna di halaman **Tukar Format** atau minta staf dalam chat.
  - Word, Excel atau PowerPoint ke PDF, dan format lama (.doc, .xls, .ppt) ke .docx, .xlsx, .pptx: hasil sama 100% seperti fail asal.
  - **PDF ke Word**: teks, jadual dan susun atur dikekalkan sedekat mungkin, dan boleh diedit. Staf boleh terus edit fail Word hasil itu.
  - **PDF ke Excel**: setiap jadual dalam PDF jadi satu helaian; nombor seperti "2,500.00" jadi nilai nombor yang boleh dikira.
  - **PDF ke PowerPoint**: setiap halaman jadi satu slaid.
  - PDF imbasan (gambar sahaja) tidak boleh ditukar terus. Minta staf dalam chat: dia baca secara visual dan bina semula.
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
- **Python 3.9+ dan pdf2docx** (percuma) untuk PDF ke Word dan PDF ke Excel. Tanpanya, dua fungsi ini dimatikan
  (staf masih boleh bina semula PDF dalam chat).
  - Windows: pasang Python dari https://www.python.org (tandakan "Add python.exe to PATH"), kemudian dalam Command Prompt: `pip install pdf2docx`
  - Mac / Ubuntu: `pip3 install pdf2docx` (di Ubuntu baharu mungkin perlu `pip3 install --break-system-packages pdf2docx` atau guna venv)
  - Sistem cari `python3`, `python` atau `py` secara automatik. Jika guna venv atau lokasi lain, tetapkan `PYTHON_PATH` dalam `.env`
    (cth `PYTHON_PATH=/opt/venv/bin/python`).
  - Semak: `python3 scripts/pdf_tukar.py semak` patut papar `ok`.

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

### Windows: guna ikon, tanpa PowerShell

Selepas `.env` diisi, klik dua kali fail **`Mula.bat`** dalam folder sistem. Kali pertama ia memasang pakej dan
membina sistem jika belum, dan menambah ikon **AI Staff Assistant** di Desktop. Selepas itu, klik ikon tersebut:
sistem hidup dan pelayar terus dibuka. Satu tetingkap "JANGAN TUTUP" akan berada di taskbar; menutupnya menghentikan sistem.

### Tukar kata laluan

Dalam **Tetapan → Tukar kata laluan**. Jika terlupa kata laluan, jana hash baharu (`npm run hash-password -- 'kata-laluan'`),
gantikan baris `MASTER_PASSWORD_HASH` dalam `.env` dan mulakan semula sistem. Hash baharu dalam `.env` mengatasi kata laluan
yang ditukar melalui Tetapan.

Jika dibuka melalui domain dengan HTTPS (contohnya di belakang Nginx), tetapkan `COOKIE_SECURE=true` dalam `.env`.

## Pasang di cloud (VPS) dengan satu arahan

Sesuai jika PC pejabat tidak sentiasa hidup. Skrip `scripts/pasang-server.sh` memasang semuanya pada VPS baharu.

**Keperluan VPS:** Ubuntu 24.04 (atau 22.04 / Debian 12), RAM 2 GB atau lebih (1 GB boleh, skrip tambah swap), cakera 20 GB.

**Pilih cara buka sistem:**

| | Domain + HTTPS | Tailscale |
|---|---|---|
| Perlu domain | Ya (subdomain domain sedia ada pun boleh, cth `staf.komasja.com`) | Tidak |
| Buka dari | Mana-mana pelayar | Hanya peranti yang dipasang Tailscale dan log masuk akaun kau |
| Sebelum mula | Tambah rekod DNS **A**: subdomain → IP VPS | Daftar akaun percuma di https://tailscale.com |

**Langkah:**

1. SSH masuk ke VPS.
2. Jalankan:
   ```bash
   git clone https://github.com/komasja-admin/staff_assistant.git && cd staff_assistant && sudo bash scripts/pasang-server.sh
   ```
3. Jawab soalan: cara buka (1 domain / 2 Tailscale), domain, nama pengguna dan kata laluan Master, kunci API Claude.
   Kata laluan dan kunci tidak dipaparkan semasa ditaip.
4. Tunggu 5 hingga 10 minit. Di hujung, skrip papar alamat untuk dibuka.

Skrip ini:

- Memasang Node.js 22, LibreOffice, fon, Python + pdf2docx, dan Caddy (HTTPS automatik, mod domain) atau Tailscale.
- Menjana `.env` (hash kata laluan, `SESSION_SECRET` rawak, `COOKIE_SECURE`) dengan kebenaran `600`.
- Menjalankan aplikasi sebagai pengguna sistem `stafai` melalui systemd. Ia hidup semula sendiri jika server reboot atau aplikasi ranap.
- Firewall `ufw`: hanya SSH, dan 80/443 (mod domain) atau port 3000 melalui Tailscale sahaja.
- Backup harian ke `/var/backups/staff-assistant` (14 hari terakhir disimpan).

Lokasi: aplikasi di `/opt/staff-assistant`, data di `/var/lib/staff-assistant/data`, tetapan di `/opt/staff-assistant/.env`.

Jika HTTPS tidak berfungsi dalam mod domain, semak rekod DNS dan pastikan port **80 dan 443** dibuka juga dalam firewall di panel
penyedia VPS (sesetengah penyedia ada firewall sendiri, cth "Security Group").

### Kemas kini ke versi terbaru

```bash
cd staff_assistant && sudo bash scripts/kemas-kini.sh
```

Data dibackup dahulu. Versi baru dibina di folder berasingan; jika build atau permulaan gagal, versi lama terus digunakan.

### Arahan berguna di server

```bash
sudo systemctl status staff-assistant     # status
sudo journalctl -u staff-assistant -f     # log
sudo nano /opt/staff-assistant/.env       # ubah tetapan
sudo systemctl restart staff-assistant    # mulakan semula selepas ubah tetapan
```

Tukar kunci API: jalankan semula `sudo bash scripts/pasang-server.sh` dan jawab **n** apabila ditanya
"Kekalkan kata laluan dan kunci API sedia ada?". Semua sesi log masuk akan tamat. Kata laluan boleh ditukar terus dalam Tetapan.

Skrip boleh dijalankan tanpa soalan dengan pemboleh ubah, contohnya
`sudo MOD=domain DOMAIN=staf.contoh.com MASTER_USER=master MASTER_PASS='...' API_KEY='sk-ant-...' bash scripts/pasang-server.sh`
(senarai penuh di atas fail skrip).

## Data & backup

Semua data disimpan dalam folder `data/` (atau `DATA_DIR` jika ditetapkan):

- `staf-ai.db`: perbualan, tetapan, teks rujukan
- `rujukan/`: fail asal yang dimuat naik
- `output/`: fail yang dijana

Backup folder ini secara berkala. Folder ini tidak dimasukkan ke dalam Git.

Di VPS (dipasang dengan skrip), backup harian automatik ada di `/var/backups/staff-assistant/staff-assistant-TARIKH.tar.gz`.
Salin sekali-sekala ke PC sendiri, contohnya `scp root@IP-VPS:/var/backups/staff-assistant/*.tar.gz .`

Pulihkan backup di VPS (gantikan TARIKH):

```bash
sudo systemctl stop staff-assistant
sudo rm -f /var/lib/staff-assistant/data/staf-ai.db-wal /var/lib/staff-assistant/data/staf-ai.db-shm
sudo tar -xzf /var/backups/staff-assistant/staff-assistant-TARIKH.tar.gz -C /var/lib/staff-assistant/data
sudo chown -R stafai:stafai /var/lib/staff-assistant/data
sudo systemctl start staff-assistant
```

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

- Edit fail asal untuk **Word, Excel dan PowerPoint**.
- Edit PowerPoint mengubah teks, jadual dan susunan slaid. Staf tidak menambah gambar, carta atau bentuk baharu, tidak mengubah
  saiz/kedudukan kotak teks, dan tidak mengubah SmartArt. Teks yang jauh lebih panjang daripada asal mungkin tidak muat; semak slaid.
- Edit Excel mengubah nilai, formula dan baris. Staf tidak menambah lajur, helaian atau carta baharu, dan tidak mengubah Pivot Table.
  Fail .xlsm (bermakro) tidak disokong.
- Edit Word mengubah teks, perenggan dan jadual. Gambar dan logo sedia ada dikekalkan, tetapi staf tidak menambah gambar baharu,
  tidak mengubah kotak teks (text box) atau carta, dan tidak menggunakan "Track Changes".
- PDF ke Word/Excel/PowerPoint mengekalkan susun atur sedekat mungkin, tetapi tidak sentiasa 100% sama (terutamanya reka bentuk
  yang rumit). Dalam Word hasil daripada PDF, setiap baris teks kadangkala jadi perenggan sendiri. Semak nombor penting.
- Gambar maksimum 5MB. Perbualan yang membaca terlalu banyak dokumen secara visual boleh jadi terlalu besar;
  mulakan "Arahan baharu" jika diminta.
- AI boleh tersilap. Semak setiap dokumen sebelum ditandatangani atau diedarkan.

## Struktur kod

```
src/
  app/(app)/          Halaman selepas log masuk (Pejabat, chat staf, Rujukan, Tukar Format, Arkib, Tetapan)
  app/api/            API: login, chat (strim), perbualan, rujukan, fail, tetapan, tukar
  components/         Sidebar, Chat
  lib/agent.ts        Gelung AI: arahan sistem staf, alat (tools), strim
  lib/staff.ts        Definisi 3 staf (skop kerja, contoh arahan)
  lib/docs/           Penjana Word, PDF, PowerPoint, Excel + kepala surat
  lib/extract.ts      Baca teks daripada dokumen rujukan
  lib/visual.ts       Potong halaman PDF untuk bacaan visual
  lib/convert.ts      Tukar format (LibreOffice, dan PDF melalui lib/pdftools.ts)
  lib/pdftools.ts     PDF ke Word / Excel melalui scripts/pdf_tukar.py (pdf2docx, PyMuPDF)
  lib/docs/wordedit.ts  Edit fail Word asal (struktur perenggan/jadual, ganti teks, tambah/padam baris)
  lib/docs/exceledit.ts Edit fail Excel asal (isi sel, sisip/padam baris dengan kemas kini formula, julat, carta)
  lib/docs/pptedit.ts   Edit fail PowerPoint asal (teks bentuk, jadual, salin/padam/susun slaid, nota)
Mula.bat                     Windows: hidupkan sistem, buka pelayar, tambah ikon Desktop
scripts/pdf_tukar.py         Penukar PDF (Python)
scripts/pasang-server.sh     Pemasangan automatik di VPS (systemd, Caddy/Tailscale, ufw, backup)
scripts/kemas-kini.sh        Kemas kini di VPS (git pull, backup, build, tukar versi dengan selamat)
public/logo-organisasi.png   Logo KOMASJA (lalai untuk kepala surat)
```

Untuk tambah staf baharu (contohnya Staf Kewangan), tambah entri dalam `src/lib/staff.ts` dan kunci `arahan_<id>` dalam `src/lib/settings.ts`.
