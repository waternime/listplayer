# LibVLC di APK Android

ListPlayer memakai `org.videolan.android:libvlc-all:3.7.8` untuk memutar video yang tidak dapat ditampilkan WebView. Artefak resmi tersedia di [Maven Central](https://repo.maven.apache.org/maven2/org/videolan/android/libvlc-all/3.7.8/) dan kode sumbernya di [VideoLAN libvlcjni](https://code.videolan.org/videolan/libvlcjni). Berkas AAR yang digunakan memiliki SHA-256 `ee3392ee90b8dc36bee683191aed1c77a250e8329b8688630d05f8f9486ed726`.

[`build.ps1`](build.ps1) mengunduh AAR ke `%LOCALAPPDATA%\ListPlayerBuild`, memeriksa SHA-256, lalu menyertakan Java API dan pustaka native `arm64-v8a` serta `armeabi-v7a` dalam APK. AAR dan media pribadi tidak masuk repositori. Untuk memakai versi LibVLC lain, ubah `$codecVersion` dan `$codecHash` pada skrip itu, lalu build ulang dan tandatangani APK sendiri. Kode integrasi ListPlayer berada di [`CodecPlayer.java`](src/id/sela/player/CodecPlayer.java).

LibVLC menggunakan LGPL-2.1. Teks lisensi ada di [`LGPL-2.1.txt`](LGPL-2.1.txt) dan disertakan dalam APK. Perubahan LibVLC tidak dibuat dalam proyek ini.
