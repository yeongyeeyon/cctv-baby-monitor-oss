# 📱 Mobile Phone Camera Setup Guide

Your CCTV Baby Monitor now fully supports **mobile phone cameras** (Android & iPhone)! Use your old phone as a dedicated baby camera.

---

## ✨ New Mobile Features

✅ **Rear Camera Support** - Automatically prefers back camera on phones  
✅ **Screen Wake Lock** - Prevents screen from sleeping during streaming  
✅ **Mobile-Optimized UI** - Responsive design for all screen sizes  
✅ **Higher Resolution** - Up to 1080p on mobile devices  
✅ **Touch-Friendly Controls** - Large buttons and easy navigation  
✅ **Auto-Play Support** - Works seamlessly on iOS and Android  

---

## 🚀 Quick Setup (Mobile as Camera)

### 1. **Open the App on Your Phone**
   - Go to your deployed URL: `https://your-app.onrender.com`
   - Or use localhost if on same network: `http://192.168.x.x:3000`

### 2. **Login**
   - Username: your configured `ADMIN_USERNAME`
   - Password: your configured broadcaster password

### 3. **Navigate to Broadcast**
   - Tap "Broadcast Camera" card
   - Grant camera and microphone permissions when prompted

### 4. **Select Camera**
   - Choose "Back Camera" or "Rear Camera" from dropdown
   - Camera preview will appear

### 5. **Start Streaming**
   - Tap the green "Start Streaming" button
   - Your phone is now the baby monitor camera! 📹

### 6. **View on Another Device**
   - Open the same URL on laptop/tablet/another phone
   - Login and tap "View Monitor"
   - You'll see the live feed! 👀

---

## 📱 Mobile Browser Permissions

### **Android (Chrome/Firefox)**
1. When prompted "Allow camera access?" → Tap **Allow**
2. When prompted "Allow microphone access?" → Tap **Allow**
3. If blocked, tap the 🔒 lock icon → Permissions → Allow Camera & Mic

### **iPhone/iPad (Safari)**
1. When prompted "Would like to access the Camera" → Tap **Allow**
2. When prompted "Would like to access the Microphone" → Tap **Allow**
3. If blocked: Settings → Safari → Camera/Microphone → Allow

---

## 💡 Pro Tips for Mobile Streaming

### **Battery Optimization**
- 🔌 Keep phone plugged into charger while streaming
- 🔋 Lower screen brightness to save battery
- ✈️ Enable "Do Not Disturb" to avoid interruptions

### **Best Positioning**
- 📐 Use a phone stand or tripod for stable view
- 🌙 Position near a night light or use phone flashlight
- 👁️ Angle camera to cover the entire crib/room

### **Network Performance**
- 📶 Use Wi-Fi instead of mobile data
- 🚀 Stay close to router for better connection
- ⚡ Close other apps to improve performance

### **Prevent Auto-Lock**
- The app uses Wake Lock API to keep screen on
- But also set screen timeout to maximum in phone settings
- **Android:** Settings → Display → Screen timeout → 30 minutes
- **iOS:** Settings → Display & Brightness → Auto-Lock → Never

---

## 🎯 Recommended Phone Setup

### **Old Phone as Dedicated Baby Monitor**
Perfect use case for your old smartphone!

1. **Reset the Phone** (optional, for security)
2. **Connect to Wi-Fi**
3. **Disable Notifications**
   - Android: Settings → Apps → Notifications → Turn off all
   - iOS: Settings → Notifications → Turn off all
4. **Enable Do Not Disturb**
5. **Plug into Charger**
6. **Open Baby Monitor App**
7. **Mount on Stand**

---

## 🌐 Access from Anywhere

### **Local Network (Free)**
- Find phone's IP: Settings → Wi-Fi → Your Network → IP Address
- Access from other devices: `http://192.168.x.x:3000`
- ⚠️ Only works on same Wi-Fi network

### **Internet Access (Cloud)**
- Deploy to Render.com (see DEPLOYMENT.md)
- Access from anywhere: `https://your-app.onrender.com`
- ✅ Works on cellular data, anywhere in the world

---

## 📊 Mobile Performance

| Feature | Android | iPhone/iPad |
|---------|---------|-------------|
| Rear Camera | ✅ Yes | ✅ Yes |
| Front Camera | ✅ Yes | ✅ Yes |
| Wake Lock | ✅ Yes | ⚠️ Safari 16.4+ |
| Audio Streaming | ✅ Yes | ✅ Yes |
| Max Resolution | 1080p | 1080p |
| Frame Rate | 15 fps | 15 fps |

---

## 🔧 Troubleshooting

### **Camera Not Working**
1. Check browser permissions (see section above)
2. Try different browser (Chrome recommended on Android)
3. Restart the phone
4. Clear browser cache

### **Stream Keeps Stopping**
1. Check Wi-Fi connection
2. Ensure phone is plugged in
3. Disable battery optimization for browser:
   - Android: Settings → Apps → Chrome → Battery → Unrestricted
4. Keep the app tab active (don't switch apps)

### **Poor Video Quality**
1. Move closer to Wi-Fi router
2. Close other apps using network
3. Reduce number of viewers
4. Check if other devices are using bandwidth

### **Screen Keeps Turning Off**
1. Wake Lock may not be supported on older phones
2. Manual fix: Increase screen timeout in settings
3. Or use a "keep screen on" app from app store

---

## 🆚 Mobile vs Webcam Comparison

| Feature | Mobile Phone | Laptop Webcam |
|---------|-------------|---------------|
| **Portability** | ⭐⭐⭐⭐⭐ | ⭐⭐ |
| **Resolution** | 1080p+ | 720p |
| **Built-in Stand** | Need stand | Built-in |
| **Battery** | Need charger | N/A |
| **Flexibility** | Can position anywhere | Limited |
| **Cost** | Free (use old phone) | Free (if you have laptop) |

---

## 📸 Camera Recommendations

### **Best Orientation:**
- **Rear Camera (Back):** Better quality, recommended
- **Front Camera (Selfie):** Works but lower quality

### **Lighting:**
Most phone cameras struggle in darkness. Solutions:
- Use a dim night light
- Enable phone's flashlight (if supported by app)
- Position near window during daytime

---

## 🎉 You're All Set!

Your phone is now a professional baby monitor camera! 

**Quick Access:**
- Phone (Camera): `https://your-app.onrender.com/broadcast.html`
- Laptop/Tablet (Monitor): `https://your-app.onrender.com/dashboard.html`

**Need Help?** Check the main README.md or DEPLOYMENT.md

---

**Made with ❤️ for parents everywhere**  
Turn any old phone into a smart baby monitor! 🍼📱
