# DiagClaw

DiagClaw adalah editor diagram isometrik untuk arsitektur aplikasi, infrastruktur, dan jaringan. Workspace menggunakan IndexedDB dan dapat dibuka kembali secara offline setelah aplikasi berhasil dimuat dan menyelesaikan cache awal.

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
