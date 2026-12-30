# DiagClaw

DiagClaw adalah editor diagram isometrik untuk arsitektur aplikasi, infrastruktur, dan jaringan. Workspace menggunakan IndexedDB dan dapat dibuka kembali secara offline setelah aplikasi berhasil dimuat dan menyelesaikan cache awal.

## Menggunakan board

- Seret area kosong untuk memilih beberapa komponen, grup, dan catatan. Shift + klik menambah atau mengurangi pilihan. Ctrl/Cmd + A memilih seluruh layer di diagram aktif. Ctrl/Cmd + D menggandakan pilihan beserta sambungan internal. Pilih **Lock** di Properties untuk mencegah perubahan tidak sengaja. Editor lain bisa membuka kuncinya.
- Seret grup untuk membawa komponen dan catatan yang titik pusatnya ada dalam grup saat mulai digeser. Garis bantu menyelaraskan posisi dan jarak pada sumbu isometrik. Tahan Alt untuk melewati panduan dan tetap mengikuti grid.
- Klik dua kali komponen atau pilih **Inside** untuk membuka diagram di dalamnya. Gunakan tombol panah kembali untuk naik satu tingkat. Penghapusan komponen juga menghapus diagram di dalamnya setelah konfirmasi.
- Ikon yang diunggah dari **Components** tersedia untuk akun yang sama di browser tersebut. Pustaka menyimpan 100 unggahan terakhir. Setiap board bisa menyematkan 32 ikon dengan batas dokumen 6 MB.
- Klik connector untuk mengatur ketebalan, label awal/tengah/akhir, panah, animasi dan port. Seret titik ujung ke salah satu dari empat port komponen. Rute otomatis mencoba menghindari komponen di jalur, dan garis yang bersilangan diberi lengkungan. **Reset route** mengembalikan rute otomatis setelah titik belok diubah manual.
- Menu di samping judul membuka **Device inventory**, **History & activity**, **Present** dan pilihan tema. Saat presentasi gunakan K untuk beralih antara laser dan pan, F untuk menyesuaikan tampilan dan Esc untuk keluar. Pilihan tema juga tersedia di beranda.
- **Export** menyediakan Excel dan PDF untuk seluruh tingkat diagram. PNG dan SVG menampilkan diagram aktif. JSON menyimpan struktur board tanpa daftar anggota, komentar atau riwayat.

## Kolaborasi dan pemulihan

Pemilik dapat membuat atau mencabut tautan tamu melalui **Shared board**. Semua pemegang tautan dapat membaca dan menyalin seluruh data diagram, termasuk detail perangkat. Tamu tidak perlu login. Mereka tidak memperoleh akses edit, komentar, maupun riwayat. Tampilan tamu memeriksa pembaruan setiap 10 detik. Membuat tautan tamu baru membatalkan tautan tamu sebelumnya.

Klik ikon mata di samping nama rekan untuk mengikuti tampilannya. Pilih **Stop** atau geser kanvas sendiri untuk berhenti. Komentar pada komponen tersedia di board bersama. Editor bisa menandai nama pengguna dengan @ untuk menampilkan pemberitahuan saat pengguna tersebut terhubung. Board menyimpan hingga 500 komentar terakhir.

Riwayat menyimpan 150 entri aktivitas dan maksimal 30 versi sebelum perubahan dengan anggaran 8 MiB per board. **Preview** lalu **Restore this version** memulihkan semua tingkat diagram. Perubahan ini berlaku untuk seluruh anggota di board bersama. Riwayat lokal terikat akun dan browser, sedangkan riwayat kolaborasi disimpan di server. Saat masuk kembali, salinan lokal yang belum dikonfirmasi server bisa ditinjau lewat **History & activity**.

## Monitoring opsional dengan Prometheus

Konfigurasi variabel ini pada service aplikasi di Portainer lalu redeploy image baru. Biarkan kosong bila hanya memakai status manual.

| Variabel | Nilai |
| --- | --- |
| `DIAGCLAW_PROMETHEUS_URL` | URL dasar Prometheus yang bisa diakses backend, misalnya `http://prometheus:9090` |
| `DIAGCLAW_MONITOR_USERS` | Email akun tepercaya yang boleh membaca status, dipisah koma. Kosong menonaktifkan akses. |
| `DIAGCLAW_PROMETHEUS_TOKEN` | Token bearer opsional untuk Prometheus. Simpan di server. |

Pada **Properties → Infrastructure**, isi **Prometheus instance** sesuai label `instance`, misalnya `db01:9100`. Backend menjalankan [instant query Prometheus](https://prometheus.io/docs/prometheus/latest/querying/api/#instant-queries) `min by (instance) (up)` setiap kali editor meminta pembaruan, sekitar 30 detik sekali. Online berarti semua target dengan label itu berhasil di-scrape. Jika target tidak ditemukan atau Prometheus tidak tersedia, board memakai status manual. Pengguna yang diizinkan bisa meminta status label instance lain pada server tersebut. Gunakan sumber monitoring yang sesuai hak akses mereka.

**Network / VLAN** membedakan jaringan dengan alamat IP yang sama. Bila kosong, pemeriksaan duplikat berlaku dalam satu tingkat diagram. Titik jingga menunjukkan konflik IP, hijau menunjukkan online, merah menunjukkan offline, dan biru menunjukkan pemeliharaan.

## Menjalankan aplikasi

Proyek dibagi menjadi `frontend` untuk React dan Vite, serta `backend` untuk server HTTP dan penyimpanan diagram di Go. Gunakan Node.js 22.12 atau lebih baru dan Go 1.25 atau lebih baru.

Dari folder proyek, instal dan build frontend, lalu jalankan server Go.

```powershell
npm.cmd --prefix frontend ci
npm.cmd --prefix frontend run build
go -C backend run .
```

Jika terminal sudah berada di folder `frontend`, jalankan perintah berikut dari sana.

```powershell
npm.cmd ci
npm.cmd run build
cd ..\backend
go run .
```

Buka [DiagClaw](http://127.0.0.1:4173/), pilih **Create an account**, lalu masuk ke workspace. Gunakan [halaman login](http://127.0.0.1:4173/login) untuk akun yang sudah ada.

Untuk menjalankan aplikasi dengan PostgreSQL, ikuti [konfigurasi PostgreSQL](#postgresql) di bawah.

Draft dan favorit disimpan per akun di browser. Jika ada draft dari versi sebelum login, draft itu disalin ke akun pertama yang membuka workspace pada alamat dan profil browser yang sama. Salinan lama tetap tersedia di penyimpanan browser. Akun yang sudah pernah masuk di browser itu dapat membuka workspace offline selama sesi belum kedaluwarsa.

- Buka **Components** dari toolbar atau tekan **/**. Klik atau tarik komponen ke kanvas. Pilih alat **Connect** dan klik komponen sumber lalu tujuan.
- Pilih garis dengan **Select**. Seret lingkaran besar di salah satu ujung untuk menghubungkannya ke komponen lain atau meletakkannya di area kosong. Seret lingkaran kecil untuk menambah atau menggeser belokan. Tekan **Esc** saat menyeret untuk membatalkan, atau pilih **Reset route** untuk menghapus belokan manual.
- Di **Properties → Arrow size**, geser slider untuk mengatur ukuran panah per garis dari 50% sampai 300%. Aktifkan **Show arrow** dan **Canvas → Connector arrows** agar panah terlihat.
- Tahan tombol kanan mouse sambil menyeret untuk menggeser kanvas dengan alat apa pun. Gulir atau **Space + seret** juga bisa digunakan. Tahan **Ctrl/Cmd** sambil menggulir untuk zoom.
- Klik area kosong lalu buka **Properties → Canvas → Board font** untuk memilih Forum atau Poppins. Font disimpan per diagram dan ikut dalam ekspor SVG dan PNG.
- Pilih komponen lalu tekan **Enter** di kolom **Subtitle** untuk menambahkan baris. Arahkan mouse ke alat untuk melihat nama dan pintasannya.
- Pakai **Note** dan **Group** untuk menambahkan keterangan dan mengelompokkan elemen. Pilih elemen di kanvas atau lewat **Layers** untuk mengeditnya di **Properties**. Ikon PNG, JPEG, WebP, dan SVG dapat ditambahkan lewat tombol **+** di **Components**.
- **Import** membuat dokumen lokal baru dari JSON DiagClaw atau FossFLOW. File FossFLOW dengan beberapa view menghasilkan satu dokumen per view. Jenis ikon bawaan dipetakan ke komponen DiagClaw berdasarkan nama, dan model FossFLOW dengan rincian visual khusus bisa terlihat berbeda setelah diimpor.
- **Export** menyediakan JSON yang bisa diedit kembali, SVG, dan PNG. Perubahan lokal disimpan otomatis saat setiap tindakan selesai.

Klik komponen di kanvas atau di **Layers** untuk menampilkannya paling depan selama dipilih. Urutan ini hanya berlaku di layar sendiri. Di **Properties**, pilih teks dalam **Subtitle** atau **Description** lalu gunakan tombol tebal, miring, garis bawah, H1 atau H2. Klik judul yang aktif sekali lagi untuk kembali ke paragraf biasa. Format subtitle ikut tersimpan dalam ekspor SVG dan PNG.

## Kolaborasi board

1. Buka diagram dan pilih **Collaborate → Create shared board** untuk membuat board bersama dari diagram tersebut.
2. Pilih **Invite → Copy link**. Pengguna baru yang masuk lewat tautan mendapat akses **View**. Anggota lama yang sudah bisa mengedit tetap mendapat akses **Edit**.
3. Buka **Invite** (pemilik) atau **Shared board** (peserta) untuk melihat akun yang sedang aktif. Pemilik dapat memilih **View** atau **Edit** di samping nama peserta. Perubahan berlaku langsung di semua tab akun tersebut dan tersimpan saat peserta keluar.
4. **View** memungkinkan peserta melihat properti, memilih layer, menggeser kanvas, menggunakan laser, dan mengekspor salinan. **Edit** juga mengizinkan perubahan pada board. Setiap akun aktif mendapat satu warna untuk kursor dan avatar.
5. Buka kembali board dari **Shared boards** di beranda.

Semua peserta perlu memakai alamat server DiagClaw yang sama dan dapat dijangkau dari perangkat masing-masing. Fitur ini memakai login DiagClaw. Kursor dan daftar peserta aktif dikirim langsung oleh satu proses backend. Jalankan satu instans backend agar semua peserta menerima perubahan dan kursor secara langsung.

## Lupa kata sandi

Pilih **Forgot password?** pada halaman login, masukkan alamat email akun, lalu buka tautan dari DiagClaw. Masukkan kata sandi baru dua kali dan masuk kembali. Tautan hanya berlaku sekali selama 15 menit. Permintaan baru menggantikan tautan sebelumnya. Jika halaman reset dimuat ulang, buka lagi tautan asli di email.

Untuk mengaktifkan email reset, isi **Environment variables** pada stack Portainer dan deploy image yang sudah memuat fitur ini. Untuk pengembangan tanpa Docker, atur variabel yang sama di lingkungan proses Go.

```dotenv
DIAGCLAW_PUBLIC_URL=https://diagclaw.example.com
DIAGCLAW_SMTP_HOST=smtp.example.com
DIAGCLAW_SMTP_PORT=587
DIAGCLAW_SMTP_FROM=noreply@example.com
DIAGCLAW_SMTP_USER=noreply@example.com
DIAGCLAW_SMTP_PASSWORD=<kata-sandi-SMTP>
```

Ganti contoh dengan domain aplikasi tanpa path dan data penyedia SMTP. Simpan kata sandi di konfigurasi server dan jangan masukkan ke Git. Gunakan port 587 untuk STARTTLS atau 465 untuk TLS langsung. Isikan alamat pengirim tanpa nama tampilan. Jika relay menerima email tanpa autentikasi, kosongkan kedua variabel pengguna dan kata sandi. Untuk pengujian lokal dengan penampung email tanpa TLS, gunakan `DIAGCLAW_PUBLIC_URL=http://127.0.0.1:4173`, `DIAGCLAW_SMTP_HOST=127.0.0.1` dan port penampung pada host yang sama dengan Go.

Tanpa konfigurasi SMTP, login dan pendaftaran tetap berjalan. Jika email tidak sampai, periksa folder spam dan log backend untuk kegagalan pengiriman. Penggantian kata sandi mencabut semua sesi server untuk akun tersebut. Draft lokal tetap tersimpan di browser dan sesi offline di perangkat lain dapat bertahan hingga kedaluwarsa atau sampai sesi diperiksa lagi secara online.

### Tes SMTP lokal

Untuk mencoba halaman [Forgot password](http://127.0.0.1:4173/forgot-password) dengan email sungguhan, isi lima variabel `DIAGCLAW_SMTP_*` pada `.env` di root proyek. Jalankan `go -C backend run .` dari root atau `go run .` dari folder `backend`. Setelah mengubah file, hentikan server lama dengan Ctrl+C dan jalankan kembali. Pastikan log menunjukkan `Password recovery configured`. Gunakan alamat yang sudah terdaftar di aplikasi lokal.

Saat dijalankan dari folder modul Go pada alamat loopback, backend membaca hanya pengaturan SMTP dari `../.env`. Gunakan satu `NAMA=nilai` per baris, dengan tanda kutip opsional dan tanpa komentar di ujung baris. Nilai di terminal diprioritaskan. Jika host SMTP di terminal berbeda, backend mengabaikan konfigurasi file. URL reset lokal mengikuti alamat dan port backend, kecuali `DIAGCLAW_PUBLIC_URL` disetel langsung di terminal. Untuk Vite, atur URL ini ke alamat frontend lokal. URL produksi dan database dalam file tidak dipakai oleh proses Go lokal. Docker Compose tetap memakai pengaturan stack.

Dari folder `backend`, jalankan tes berikut. Cukup gunakan Go. Akun uji dibuat di direktori sementara dan email ditangkap di memori oleh server SMTP di `127.0.0.1`. Tes memeriksa pengiriman, tautan reset, penggantian kata sandi, dan login ulang.

```powershell
go test -v -count=1 -run '^TestLocalSMTP' .
```

Untuk memeriksa koneksi ke penyedia email dari PowerShell, ganti contoh berikut dengan host dan domain yang sesuai. Gunakan jendela PowerShell baru agar pengaturan tes terpisah dari sesi pengembangan.

```powershell
$env:DIAGCLAW_SMTP_HOST = "smtp.example.com"
$env:DIAGCLAW_SMTP_PORT = "587"
$env:DIAGCLAW_PUBLIC_URL = "https://diagclaw.example.com"
go run . -check-smtp
```

Mode `-check-smtp` memakai jalur koneksi yang sama dengan pengiriman email sampai sapaan SMTP dan negosiasi TLS selesai. Mode ini tidak membuka database, tidak menjalankan HTTP, tidak login dan tidak mengirim email. Host loopback tanpa pengguna SMTP bisa memakai koneksi lokal tanpa TLS untuk penampung email. Hasil `SMTP ready` hanya berlaku untuk jaringan tempat perintah dijalankan. Tutup jendela PowerShell setelah pengujian untuk membuang variabel sementara.

Setelah image yang memuat perintah ini terpasang di Portainer, buka **Containers → diagclaw-diagram-ic-1 → Console** dengan `/bin/sh`. Jalankan `/usr/local/bin/diagram-ic -check-smtp` untuk membandingkan hasil dari jaringan container dengan laptop. Perintah ini memakai konfigurasi container yang sudah ada.

### Tes endpoint SMTP dari laptop atau host Docker

Jalankan dari root proyek dengan Node.js 22 atau lebih baru. Skrip tidak melakukan login atau mengirim email. Tanpa argumen, skrip membaca host, port, dan URL aplikasi dari ENV atau `.env` di root proyek.

```powershell
node scripts/check-smtp.mjs
node scripts/check-smtp.mjs smtp.example.com 465 diagclaw.example.com
node scripts/check-smtp.mjs smtp.example.com 587 diagclaw.example.com
```

Untuk membandingkan dengan jalur jaringan container produksi, jalankan dari terminal Linux **host Docker** yang menjalankan DiagClaw. Ganti host SMTP, port, dan nama domain aplikasi. Perintah berikut hanya memerlukan file skrip dan image Node, tanpa menyalin `.env` atau memasang Node di container aplikasi.

```sh
docker run --rm -i --network container:diagclaw-diagram-ic-1 \
  --read-only --cap-drop ALL --security-opt no-new-privileges --user node \
  node:22-alpine node --input-type=module - smtp.example.com 465 diagclaw.example.com \
  < scripts/check-smtp.mjs
```

Port 465 langsung menggunakan TLS. Port 587 melakukan EHLO, STARTTLS, negosiasi TLS, lalu EHLO ulang. Jika gagal, lihat `stage` dan `reason`. Hasil `SMTP ready` memastikan koneksi dan sapaan SMTP berhasil dengan sertifikat terverifikasi. Pengujian ini tidak memeriksa kredensial atau penerimaan pesan oleh kotak masuk.

### Membaca log email reset di Portainer

Buka **Containers → diagclaw-diagram-ic-1 → Logs**. Cari `Password reset email delivery failed`. Kode HTTP 202 hanya menandakan permintaan diterima aplikasi. Pengiriman email berlangsung setelahnya.

| Contoh log | Yang perlu diperiksa |
| --- | --- |
| `stage=connect reason=dns_lookup_failed` | Nama host SMTP dan resolusi DNS dari jaringan container. |
| `stage=connect reason=timeout` atau `reason=connection_refused` | Port SMTP, koneksi keluar server, dan ketersediaan layanan SMTP. |
| `stage=greeting` atau `stage=hello` | Respons awal server dan jawaban untuk EHLO/HELO. DiagClaw menyapa server dengan nama host dari `DIAGCLAW_PUBLIC_URL`. |
| `stage=starttls` | Respons server terhadap perintah STARTTLS. Pastikan penyedia mendukung STARTTLS pada port yang dipilih. |
| `stage=tls_handshake` atau `stage=tls` | Negosiasi TLS setelah STARTTLS atau TLS langsung di port 465. Periksa nama host SMTP, sertifikat dan log koneksi server. |
| `stage=hello_after_tls` | Respons terhadap EHLO setelah TLS tersambung. Autentikasi belum dimulai. |
| `stage=auth smtp_code=535` | Server menolak autentikasi. Periksa akun SMTP, kata sandi dan izin SMTP akun. |
| `stage=sender` atau `stage=recipient` | Izin alamat pengirim, alamat tujuan dan kebijakan relay. |
| `stage=data`, `stage=write` atau `stage=accept` | Periksa log server email pada waktu yang sama untuk mengetahui apakah pesan diterima. |

Log hanya menampilkan tahap dan kategori atau kode balasan SMTP. Jika masih muncul pesan lama tanpa `stage=`, periksa versi image yang berjalan. Untuk `reason=timeout`, cocokkan waktu dan zona waktu log container dengan log server email. DiagClaw memberi waktu 30 detik untuk STARTTLS, termasuk negosiasi TLS dan EHLO kedua, terpisah dari 15 detik untuk sapaan awal dan 15 detik untuk EHLO pertama.

## PostgreSQL

Docker Compose menjalankan DiagClaw dan PostgreSQL. Buka [DiagClaw](http://127.0.0.1:4173/) setelah kedua layanan siap.

```powershell
docker compose up --build
```

PostgreSQL menyimpan akun, sesi login, board bersama, undangan, dan snapshot server secara persisten di volume `postgres-data`. Draft pribadi dan favorit tetap tersimpan di IndexedDB supaya bisa dipakai offline. Compose memakai kata sandi lokal bawaan `diagclaw-local`. Untuk instalasi selain pengembangan lokal, set `DIAGCLAW_POSTGRES_PASSWORD` sebelum volume pertama kali dibuat.

Jika PostgreSQL sudah berjalan sendiri, buat role login dan database sebagai administrator PostgreSQL. Perintah berikut dijalankan di `psql`. Perintah `\password` meminta kata sandi secara interaktif.

```sql
CREATE ROLE diagclaw LOGIN;
\password diagclaw
CREATE DATABASE diagclaw OWNER diagclaw;
```

Lalu jalankan backend dari folder proyek dengan mengisi kata sandi role PostgreSQL tersebut. Untuk server PostgreSQL jarak jauh, gunakan pengaturan TLS yang sesuai dengan server.

```powershell
$env:PGPASSWORD = 'kata-sandi-role-di-postgresql'
$env:DATABASE_URL = 'postgres://diagclaw@127.0.0.1:5432/diagclaw?sslmode=disable'
go -C backend run .
```

Saat backend dinyalakan, skema dibuat otomatis dan data JSON lama diimpor satu kali dalam satu transaksi. Hentikan backend lama sebelum menjalankan migrasi agar semua perubahan terakhir ikut terbaca. Backend membaca `.diagram-data` secara default, atau direktori yang dipilih lewat `DIAGRAM_IC_STORAGE_DIR`. Pengguna Compose dengan data lama dapat memakai kembali volume `diagram-data` yang sama. File sumber tetap tersedia setelah impor. Bila `DATABASE_URL` kosong, backend tetap memakai penyimpanan JSON lokal. Bila koneksi PostgreSQL gagal saat startup, backend berhenti dengan pesan kesalahan.

## Deploy lewat Portainer

### Image dari GitHub Packages

Push ke branch `master` menjalankan workflow **Publish DiagClaw image**. Workflow juga dapat dijalankan dari tab **Actions → Publish DiagClaw image → Run workflow** dengan memilih `master`. GitHub Actions menggunakan `GITHUB_TOKEN` bawaan untuk menerbitkan image Linux amd64 dan arm64 ke `ghcr.io/aryaprtm11/diagclaw` dengan tag `latest` dan SHA commit.

Setelah workflow berhasil, atur image dan kebijakan pull lewat **Edit stack settings → Environment variables** pada stack DiagClaw.

```dotenv
DIAGCLAW_IMAGE=ghcr.io/aryaprtm11/diagclaw:latest
DIAGCLAW_PULL_POLICY=always
```

Pakai `compose.yml` dari branch `master` lalu klik **Pull and redeploy**. Untuk paket privat, tambahkan `ghcr.io` sebagai **Custom registry** di Portainer dengan nama pengguna GitHub dan token klasik berizin `read:packages` dari akun yang punya akses ke paket. Pilih registry tersebut pada stack. Paket publik dapat ditarik tanpa login.

### Image yang dibangun di server

Build image dari folder repo DiagClaw di server Docker yang dikelola Portainer.

```sh
docker build -t diagclaw:local .
```

Build backend mengunduh modul Go pada layer tersendiri, mencoba sumber modul langsung jika proxy gagal, dan mengulang unduhan saat terjadi gangguan. Dari terminal server Docker, gunakan `docker build --build-arg GOPROXY=direct -t diagclaw:local .` jika server dapat menjangkau repositori sumber secara langsung.

Pada stack Git di Docker Standalone, gunakan **Repository reference** `refs/heads/master` dan **Compose path** `compose.yml`. Di pengaturan stack, hapus nilai `DIAGCLAW_IMAGE` atau `DIAGCLAW_PULL_POLICY` dari konfigurasi registry sebelumnya agar Portainer memakai image lokal. Pilih **Pull and redeploy** dengan opsi **Re-pull image** dimatikan. Untuk memperbarui aplikasi, ambil kode terbaru dan build kembali image di server Docker sebelum redeploy.

Untuk pengembangan, `docker compose up --build` memakai `compose.override.yml` dan membangun image dari kode lokal.

### Akses lewat IP server atau domain

Untuk akses langsung di LAN, atur `DIAGCLAW_BIND_IP=0.0.0.0` di **Environment variables** pada stack, lalu redeploy. Buka `http://IP-SERVER:4173` dari perangkat lain. Kamu juga bisa mengisi IP LAN tertentu sebagai alamat bind. Untuk akses HTTP langsung di LAN, gunakan `DIAGRAM_IC_SECURE_COOKIES=false`.

Untuk akses dari internet, gunakan reverse proxy HTTPS dan atur `DIAGRAM_IC_SECURE_COOKIES=true`. Reverse proxy yang berjalan langsung di host Docker dapat meneruskan permintaan ke `http://127.0.0.1:4173` dengan alamat bind bawaan. Jika proxy juga berjalan sebagai container, sambungkan proxy ke jaringan stack dan gunakan `http://diagram-ic:3000`. Teruskan header `Host` publik ke aplikasi.

## Penyimpanan server

Penyimpanan opsional menyediakan ruang bersama untuk akun yang sudah masuk dan memiliki token akses. Server menyimpan snapshot dan tiga revisi sebelumnya. Menu **Server storage** menyediakan penerbitan snapshot, pengarsipan yang bisa dibatalkan, dan pemulihan versi sebelumnya sebagai dokumen lokal baru. Selama sesi server terhubung, perubahan dari dokumen yang diterbitkan atau dibuka dari server ikut disinkronkan. Penyimpanan lokal tetap berjalan saat jaringan putus. Konflik versi menjeda sinkronisasi dan perubahan lokal dapat diterbitkan sebagai salinan terpisah.

Jalankan dengan token acak minimal 16 karakter. Masukkan nilai token yang sama di menu **Server storage**. Default server mengikat ke alamat loopback. Untuk akses lewat jaringan, tempatkan aplikasi di belakang reverse proxy HTTPS dan atur `HOST` sesuai kebutuhan.

```powershell
$env:DIAGRAM_IC_TOKEN = (node -e "console.log(require('node:crypto').randomBytes(24).toString('hex'))")
go -C backend run .
```

Docker Compose membaca `DIAGRAM_IC_TOKEN` dari lingkungan. Untuk deployment di balik reverse proxy HTTPS, tetapkan `DIAGRAM_IC_SECURE_COOKIES=true` dan teruskan host publik ke Go.

## Mode pengembangan

Jalankan backend dan Vite di terminal terpisah.

```powershell
# Terminal backend
$env:PORT = '8080'
go -C backend run .

# Terminal frontend
npm.cmd --prefix frontend run dev
```

Buka [Vite](http://127.0.0.1:5173/). Vite meneruskan `/api` ke backend di port 8080. Browser menyimpan data port 5173 terpisah dari port 4173. Cache offline tersedia pada build produksi.

## Pengujian

```powershell
npm.cmd --prefix frontend test
go -C backend test ./...
```

Tes mencakup impor dengan ID baru, kompatibilitas model FossFLOW, ikon kustom, SVG, autentikasi, pemulihan revisi, serta edit bersamaan dan sinkronisasi kursor di board bersama.

Set `DIAGCLAW_TEST_DATABASE_URL` ke URL PostgreSQL untuk menyertakan tes migrasi dan persistensi. Tes ini memakai skema sementara pada database tersebut.
