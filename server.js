const express = require("express");
const admin = require("firebase-admin");

const app = express();
app.use(express.json());

const serviceAccount = JSON.parse(
  process.env.FIREBASE_SERVICE_ACCOUNT
);

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount)
});

const db = admin.firestore();
const messaging = admin.messaging();

app.get("/", (req, res) => {
  res.send("Notification Server is running");
});

// Android app থেকে FCM token সংরক্ষণ
app.post("/register", async (req, res) => {
  try {
    const { token } = req.body;

    if (typeof token !== "string" || !token.trim()) {
      return res.status(400).json({
        success: false,
        message: "Token is required"
      });
    }

    await db.collection("devices").doc(token).set({
      token,
      updatedAt: admin.firestore.FieldValue.serverTimestamp()
    });

    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ success: false });
  }
});

// URL দিয়ে একটি নোটিফিকেশন পাঠানো
app.get("/send", async (req, res) => {
  res.set("Cache-Control", "no-store");

  if (!process.env.SEND_KEY ||
      req.query.key !== process.env.SEND_KEY) {
    return res.status(403).json({
      success: false,
      message: "Invalid key"
    });
  }

  const { title, body, image } = req.query;

  if (typeof title !== "string" || !title.trim() ||
      typeof body !== "string" || !body.trim()) {
    return res.status(400).json({
      success: false,
      message: "Title and body are required"
    });
  }

  if (image && typeof image !== "string") {
    return res.status(400).json({
      success: false,
      message: "Invalid image URL"
    });
  }

  try {
    if (image) {
      const url = new URL(image);
      if (url.protocol !== "https:") {
        throw new Error("Image must use HTTPS");
      }
    }
  } catch {
    return res.status(400).json({
      success: false,
      message: "Invalid image URL"
    });
  }

  try {
    const snapshot = await db.collection("devices").get();

    const tokens = snapshot.docs
      .map(doc => doc.data().token)
      .filter(Boolean);

    if (!tokens.length) {
      return res.status(404).json({
        success: false,
        message: "No registered devices"
      });
    }

    const notification = { title, body };

    if (image) {
      notification.imageUrl = image;
    }

    let successCount = 0;
    let failureCount = 0;

    // FCM প্রতি ব্যাচে সর্বোচ্চ 500 token নেয়
    for (let i = 0; i < tokens.length; i += 500) {
      const result = await messaging.sendEachForMulticast({
        tokens: tokens.slice(i, i + 500),
        notification
      });

      successCount += result.successCount;
      failureCount += result.failureCount;
    }

    await db.collection("notification_history").add({
      title,
      body,
      image: image || "",
      successCount,
      failureCount,
      sentAt: admin.firestore.FieldValue.serverTimestamp()
    });

    res.json({
      success: true,
      totalDevices: tokens.length,
      successCount,
      failureCount
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Notification processing failed"
    });
  }
});

app.listen(process.env.PORT || 3000);
