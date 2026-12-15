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

Draft dan favorit disimpan per akun di browser. Jika ada draft dari versi sebelum login, draft itu disalin ke akun pertama yang membuka workspace pada alamat dan profil browser yang sama. Salinan lama tetap tersedia di penyimpanan browser. Akun yang sudah pernah masuk di browser itu dapat membuka workspace offline selama sesi belum kedaluwarsa.

- Buka **Components** dari toolbar atau tekan **/**. Klik atau tarik komponen ke kanvas. Pilih alat **Connect** dan klik komponen sumber lalu tujuan.
- Gulir untuk menggeser kanvas. Tahan **Ctrl/Cmd** sambil menggulir untuk zoom, atau tahan **Space** sambil menyeret untuk menggeser.
- Pakai **Note** dan **Group** untuk menambahkan keterangan dan mengelompokkan elemen. Pilih elemen di kanvas atau lewat **Layers** untuk mengeditnya di **Properties**. Ikon PNG, JPEG, WebP, dan SVG dapat ditambahkan lewat tombol **+** di **Components**.
- **Import** membuat dokumen lokal baru dari JSON DiagClaw atau FossFLOW. File FossFLOW dengan beberapa view menghasilkan satu dokumen per view. Jenis ikon bawaan dipetakan ke komponen DiagClaw berdasarkan nama, dan model FossFLOW dengan rincian visual khusus bisa terlihat berbeda setelah diimpor.
- **Export** menyediakan JSON yang bisa diedit kembali, SVG, dan PNG. Perubahan lokal disimpan otomatis saat setiap tindakan selesai.

## Kolaborasi board

1. Buka diagram dan pilih **Collaborate → Create shared board** untuk membuat board bersama dari diagram tersebut.
2. Pilih **Invite → Copy link**. Pengguna yang membuka tautan dan masuk ke akun DiagClaw dapat langsung mengedit.
3. Buka kembali board dari **Shared boards** di beranda. Saat board dibuka bersama, perubahan dan kursor berlabel nama terlihat langsung.

Semua peserta perlu memakai alamat server DiagClaw yang sama dan dapat dijangkau dari perangkat masing-masing. Fitur ini memakai login DiagClaw. Data board bersama disimpan di `collaboration/rooms` di bawah direktori penyimpanan server.

## Penyimpanan server

Penyimpanan opsional menyediakan ruang bersama untuk akun yang sudah masuk dan memiliki token akses. Server menyimpan snapshot dan tiga revisi sebelumnya. Menu **Server storage** menyediakan penerbitan snapshot, pengarsipan yang bisa dibatalkan, dan pemulihan versi sebelumnya sebagai dokumen lokal baru. Selama sesi server terhubung, perubahan dari dokumen yang diterbitkan atau dibuka dari server ikut disinkronkan. Penyimpanan lokal tetap berjalan saat jaringan putus. Konflik versi menjeda sinkronisasi dan perubahan lokal dapat diterbitkan sebagai salinan terpisah.

Jalankan dengan token acak minimal 16 karakter. Masukkan nilai token yang sama di menu **Server storage**. Default server mengikat ke alamat loopback. Untuk akses lewat jaringan, tempatkan aplikasi di belakang reverse proxy HTTPS dan atur `HOST` sesuai kebutuhan.

```powershell
$env:DIAGRAM_IC_TOKEN = (node -e "console.log(require('node:crypto').randomBytes(24).toString('hex'))")
go -C backend run .
```

Data akun dan sesi berada di `.diagram-data/auth`. Diagram di server berada di `.diagram-data` secara default, dan Go bisa membaca file diagram yang dibuat versi sebelumnya. Atur `DIAGRAM_IC_STORAGE_DIR` untuk memilih lokasi lain, dan batasi akses ke cadangan folder ini. Untuk deployment di balik reverse proxy HTTPS, tetapkan `DIAGRAM_IC_SECURE_COOKIES=true` dan teruskan host publik ke Go.

`docker compose up --build` juga menjalankan aplikasi di port 4173. Compose membaca `DIAGRAM_IC_TOKEN` dari lingkungan dan menyimpan snapshot server di volume `diagram-data`.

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
