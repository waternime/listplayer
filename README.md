# Waternime

Pemutar video dan musik pribadi untuk Android dan Windows. Gambar sampul dan ikon anime ada di dalam aplikasi. Media, lirik, dan riwayat putar disimpan di perangkat.

## Unduh dan pasang

- Buka halaman [rilis terbaru Waternime](https://github.com/waternime/Waternime-Player/releases/latest).
- **Android 8 ke atas** — di browser HP, buka bagian **Assets** lalu ketuk `Waternime-Android.apk`. Setelah unduhan selesai, buka APK dan ketuk **Instal**. Jika Android meminta izin memasang aplikasi, izinkan untuk browser atau pengelola file yang sedang digunakan. Jika Sela sudah terpasang, pasang APK sebagai pembaruan agar data lama tetap tersedia.
- **Windows x64** — dari **Assets** rilis yang sama, unduh `Waternime-Windows-x64.zip`. Ekstrak seluruh ZIP, lalu jalankan `Waternime.exe` di folder hasil ekstraksi. Tutup Sela lebih dulu bila masih terbuka.

## Koleksi dan pemutar

1. Tekan **Pilih folder** saat pertama kali membuka pemutar. Waternime membaca video dan musik di dalam folder beserta subfoldernya.
2. Untuk menyimpan folder tambahan, buka **Koleksi → Tambah folder**. Media yang sedang diputar tetap berjalan. Klik salah satu kartu folder untuk beralih dan kembali ke pemutar.
3. Klik salah satu media di **Antrean**. Gerakkan mouse atau sentuh video untuk menampilkan bilah waktu, putar/jeda, sebelumnya, berikutnya, volume, dan layar penuh. Bilah waktu tetap tersedia saat layar penuh.
4. Buka **Lirik → Tambah lirik**, masukkan teks, lalu **Simpan**. Setiap file memiliki liriknya sendiri.

Waternime mengingat folder aktif, file, posisi putar, dan status putar atau jeda tanpa batas waktu. Setiap folder menyimpan posisi lanjutannya sendiri. Bila file atau drive sementara tidak tersedia, posisinya tetap tersimpan. Sambungkan kembali lalu buka folder dari Koleksi. Memindahkan atau mengganti nama file dapat mengubah identitas yang digunakan untuk lirik dan posisi putar. Dukungan codec mengikuti perangkat.

Folder yang terakhir disimpan Sela otomatis masuk Koleksi, bersama sesi dan lirik yang masih tersimpan. Folder lain yang dulu pernah dibuka di Sela dapat ditambahkan kembali sekali.

## Kode dan build

- `web/` berisi antarmuka bersama, pemutar, dan editor lirik.
- `android/` berisi aplikasi Java dan WebView. Storage Access Framework menyimpan izin baca untuk folder pilihan. SharedPreferences menyimpan koleksi, posisi, dan lirik.
- `desktop/` berisi aplikasi Electron. Profil Windows tetap memakai `%APPDATA%\Sela` agar data lama dapat digunakan setelah pembaruan.

Jalankan dari direktori proyek menggunakan PowerShell.

```powershell
.\android\build.ps1
.\desktop\build.ps1
```

Build Android menggunakan JDK 17+, Android SDK Platform 36, dan Build Tools 35+. Lokasi dapat diberikan melalui `-JdkRoot`, `-SdkRoot`, dan `-BuildTools`. Kunci pembaruan pribadi berada di `%LOCALAPPDATA%\Sela\signing`. Build Windows memakai runtime Electron x64 dan memeriksa checksum alat yang diunduh. Kedua paket dihasilkan di `dist/`.

Sampul dan ikon diadaptasi dari `127039969_p0_master1200.jpg` dari koleksi gambar pribadi. DM Sans disertakan dengan lisensinya di `web/assets/DM-Sans-LICENSE.txt`.
