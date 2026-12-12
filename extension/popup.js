async function init() {
  const manifest = chrome.runtime.getManifest();
  document.getElementById("version").textContent = `גרסה ${manifest.version}`;

  const { apiToken, userName, userEmail, identityConflict } = await chrome.storage.local.get(["apiToken", "userName", "userEmail", "identityConflict"]);

  if (apiToken && userName) {
    document.getElementById("dot").className = "dot dot-green";
    document.getElementById("statusText").textContent = "מחובר ופעיל";
    document.getElementById("statusSub").textContent = "בודק פוסטים אוטומטית (כל 1-5 דקות)";
    document.getElementById("userBox").style.display = "block";
    document.getElementById("userName").textContent = userName;
    document.getElementById("userEmail").textContent = userEmail || "";
    document.getElementById("footer").textContent = "פרסום ברקע פעיל";
    if (identityConflict?.siteEmail) {
      // מישהו אחר מחובר לאתר בדפדפן הזה - התוסף ממשיך לפרסם רק בשם המשתמש שלמעלה
      document.getElementById("dot").className = "dot dot-yellow";
      document.getElementById("footer").textContent = `שים לב: באתר מחובר ${identityConflict.siteEmail} - התוסף ממשיך לפרסם רק בשם ${userName}`;
    }
  } else {
    document.getElementById("dot").className = "dot dot-yellow";
    document.getElementById("statusText").textContent = "לא מחובר";
    document.getElementById("statusSub").textContent = "היכנס לאתר כדי להתחיל";
    document.getElementById("footer").innerHTML = '<a href="https://matara-publisher.vercel.app/login" target="_blank">לחץ כאן להתחברות →</a>';
  }
}

init();
