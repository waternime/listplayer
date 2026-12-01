# Lisensi dan atribusi

[Lisensi MIT](LICENSE) berlaku untuk kode aplikasi ListPlayer yang ditulis untuk proyek ini. Aset dan komponen berikut memiliki ketentuan masing-masing.

| Komponen | Keterangan |
| --- | --- |
| DM Sans | Font bawaan memakai SIL Open Font License 1.1. Salinan lisensi disertakan pada [DM-Sans-LICENSE.txt](web/assets/DM-Sans-LICENSE.txt). |
| Electron dan komponen Chromium | Distribusi Windows memakai Electron. Arsip Windows menyertakan pemberitahuan lisensi Electron dan Chromium, termasuk lisensi komponen pihak ketiga. |
| LibVLC 3.7.8 untuk Android | APK menyertakan pustaka pemutar VideoLAN dari `org.videolan.android:libvlc-all:3.7.8` di bawah LGPL 2.1. [Teks lisensi](android/LGPL-2.1.txt) ikut dimasukkan ke APK pada `assets/licenses/LGPL-2.1.txt`. [Kode sumber LibVLC Android](https://code.videolan.org/videolan/libvlcjni) tersedia dari VideoLAN. Proyek ini menyediakan [skrip build](android/build.ps1) yang mengunduh AAR resmi dengan SHA-256 tetap; AAR dapat diganti saat membangun ulang aplikasi. Lisensi MIT proyek ini hanya berlaku untuk kode ListPlayer. |
| FFmpeg opsional untuk Windows | ListPlayer dapat memakai FFmpeg dan FFprobe yang sudah tersedia di komputer untuk mengalirkan video sementara. Berkas FFmpeg tidak disertakan dalam arsip Windows. [Lisensi dan sumber FFmpeg](https://ffmpeg.org/legal.html) mengikuti pemasangan milik pengguna. |
| Ilustrasi anime | Sampul pada `web/assets/anime-cover.webp` berasal dari berkas koleksi `127039969_p0_master1200.jpg`. Ikon ListPlayer di web, Android, dan Windows menggunakan potongan ilustrasi Chitanda Eru dari koleksi yang sama. Hak atas ilustrasi berada pada pemilik masing-masing. Penggunaan ulang ilustrasi atau potongannya memerlukan dasar izin tersendiri. |
