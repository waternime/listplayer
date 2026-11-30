# ListPlayer

Pemutar video dan musik lokal untuk Android dan Windows. Pilih folder media sekali, lalu ListPlayer dapat melanjutkan file terakhir dari posisi yang tersimpan. Lirik bisa ditulis sendiri dan dibaca sambil memutar video. Semua fitur pemutar berjalan tanpa akun dan tanpa database.

## Unduh dan pasang

Paket Android dan Windows tersedia di bagian **Assets** pada [rilis terbaru ListPlayer](https://github.com/waternime/listplayer/releases/latest).

- **Android 8 ke atas** — buka halaman rilis di browser HP, ketuk `ListPlayer-Android.apk`, lalu buka unduhan dan pilih **Instal**. Jika Android meminta izin pemasangan, izinkan untuk browser atau pengelola file yang sedang digunakan.
- **Windows x64** — unduh `ListPlayer-Windows-x64.zip`, ekstrak seluruh ZIP ke folder yang dapat kamu tulis, lalu buka `ListPlayer.exe`. Dalam proyek lokal, program hasil ekstraksi dapat dijalankan dari `dist/ListPlayer/ListPlayer.exe`.

## Koleksi dan pemutar

1. Tekan **Pilih folder** saat pertama kali membuka pemutar. ListPlayer membaca video dan musik di dalam folder beserta subfoldernya.
2. Untuk menambahkan folder lain, buka **Koleksi → Tambah folder**. Tekan kartu folder untuk membukanya di pemutar.
3. Pilih media di **Antrean**. Gerakkan mouse atau sentuh video untuk melihat kontrol putar/jeda, sebelumnya, berikutnya, volume, posisi waktu, dan layar penuh. Pada desktop, judul tampil di atas video. Gambar mini berasal dari cuplikan awal masing-masing video dan dimuat saat mendekati layar.
4. Buka **Lirik → Tambah lirik**, masukkan teks, lalu tekan **Simpan**.

Setiap folder mengingat file terakhir, posisi putar, dan status putar atau jeda. Jika drive sedang dilepas, sambungkan kembali dan buka folder dari Koleksi untuk melanjutkan. Dukungan codec mengikuti perangkat.

## Data portabel di Windows

ListPlayer 1.2.1 menyimpan data pribadi di folder `Data` di sebelah `ListPlayer.exe`.

| Berkas | Isi |
| --- | --- |
| `Data/player.json` | Pengaturan, folder aktif, file terakhir dan posisi putar tiap folder |
| `Data/folder-catalog.json` | Daftar folder dalam Koleksi |
| `Data/Lirik/lirik.json` | Teks lirik |

Untuk mencadangkan data atau memperbarui versi portabel, tutup aplikasi lalu salin seluruh folder `Data` ke sebelah `ListPlayer.exe` baru sebelum menjalankannya. Folder media tetap berada di lokasi yang kamu pilih.

## Cadangan lirik

Tekan **Koleksi → Ekspor lirik** untuk menyimpan salinan JSON. Untuk memindahkannya ke perangkat lain, salin berkas JSON dan media, tambahkan folder media ke Koleksi lalu pilih **Impor lirik**. Impor menambahkan entri baru dan mempertahankan teks lokal jika ada konflik.

Di Windows, tekan **Koleksi → Buka folder lirik** untuk membuka `Data/Lirik`. Di Android, aplikasi menyimpan lirik di direktori pribadi ListPlayer.

## Pembaruan dari Waternime atau Sela

- **Android** — pasang APK ListPlayer 1.2.1 sebagai pembaruan agar izin folder, riwayat putar, dan lirik lama tetap tersedia.
- **Windows** — tutup aplikasi lama sebelum membuka ListPlayer. Jika versi Waternime sebelumnya sudah memiliki folder `Data` di sebelah program, salin folder itu ke sebelah `ListPlayer.exe`. ListPlayer juga dapat membaca simpanan versi terdahulu dari `%APPDATA%\Sela` serta lirik lama dari `Waternime/Lirik/lirik.json` di Dokumen pengguna. Profil runtime Electron tetap memakai `%APPDATA%\Sela` agar aplikasi mengenali versi lama yang sedang berjalan.
- Folder terakhir dari Sela masuk ke Koleksi bersama sesi yang tersimpan. Folder lain yang pernah dibuka dapat ditambahkan kembali. Sambungkan drive berisi media lama sebelum mengekspor lirik agar aplikasi dapat mencocokkan lirik dengan file yang sama setelah dipindahkan.

## Kode dan build

- `web/` berisi antarmuka bersama, pemutar, dan editor lirik.
- `android/` berisi aplikasi Java dan WebView. Storage Access Framework menyimpan izin baca untuk folder pilihan.
- `desktop/` berisi aplikasi Windows berbasis Electron.

Jalankan dari direktori proyek menggunakan PowerShell.

```powershell
.\android\build.ps1
.\desktop\build.ps1
```

Build Android menggunakan JDK 17+, Android SDK Platform 36, dan Build Tools 35+. Lokasi dapat diberikan melalui `-JdkRoot`, `-SdkRoot`, dan `-BuildTools`. Build Windows memakai runtime Electron x64 dan memeriksa checksum alat yang diunduh. Kedua paket dihasilkan di `dist/`.

## Lisensi

Kode ListPlayer menggunakan lisensi MIT. Ketentuan untuk gambar, font, dan komponen pihak ketiga tercantum terpisah. [Lisensi kode](LICENSE) · [Pemberitahuan pihak ketiga](THIRD_PARTY_NOTICES.md)
