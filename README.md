# Yahxi Watch App

Arkadaşlarınla **sınırsız FPS & çözünürlükle** düşük gecikmeli ekran paylaşımı yapabileceğin, senkronize **YouTube** veya **film/video** izleyebileceğin, sesli konuşup fotoğraf/video paylaşabileceğin masaüstü (`.exe`) ve Android (`.apk`) uyumlu modern izleme uygulaması.

## İnternetten Her Yerden Bağlanma (Ücretsiz Bulut Kurulumu — Render.com)
Farklı evlerdeki / mobil verideki arkadaşlarınla **Sunucu Adresi** sormadan doğrudan bağlanmak için projeyi ücretsiz Render.com'a yükleyebilirsin (kredi kartı gerekmez):

1. Bu klasörü GitHub'da yeni bir repo'ya yükle:
   ```powershell
   git remote add origin https://github.com/KULLANICI_ADIN/yahxi-watch-app.git
   git push -u origin main
   ```
2. [Render.com](https://render.com) hesabına gir → **New +** → **Blueprint** (veya **Web Service**) → GitHub repo'nu seç (`render.yaml` ve `Dockerfile` otomatik tanınır).
3. Render sana kalıcı bir HTTPS adresi verecek (örneğin `https://yahxi-watch.onrender.com`).
4. Bu adresi hem `.exe` hem `.apk` içine kalıcı olarak gömmek için tek komutu çalıştır:
   ```powershell
   .\scripts\build-cloud-releases.ps1 -ServerUrl "https://yahxi-watch.onrender.com"
   ```
5. Artık [releases/Yahxi-Watch-Desktop.exe](releases/Yahxi-Watch-Desktop.exe) ve [releases/Yahxi-Watch.apk](releases/Yahxi-Watch.apk) dosyalarında hiçbir IP/sunucu adresi kutusu görünmez; herkes uygulamayı açıp direkt giriş yapabilir.

> **Not (Farklı Ağlarda Ekran/Ses Aktarımı):** Render üzerinde isteğe bağlı olarak `TURN_URL`, `TURN_USER`, `TURN_PASS` ortam değişkenlerini tanımlarsan WebRTC bağlantıları en sıkı mobil operatör NAT'larında bile otomatik relay üzerinden kurulur.

## Hazır Yerel Dosyalar (`releases/`)
- **Windows Masaüstü (`.exe`)**: `releases/Yahxi-Watch-Desktop.exe`
- **Android Mobil (`.apk`)**: `releases/Yahxi-Watch.apk`

## Kaynaktan Çalıştırma (Geliştiriciler İçin)
```bash
npm run install:all
npm run build
npm start
```
Tarayıcıdan `http://localhost:3001` adresini açabilirsin.
