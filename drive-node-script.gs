/**
 * ============================================================================
 * CLOUD VAULT GALLERY — GOOGLE DRIVE STORAGE NODE (Google Apps Script)
 * ============================================================================
 * Deploy this script on EACH of your 10-15 Gmail accounts (15 GB free each).
 * Every Gmail account acts as an independent 15 GB storage node with automatic
 * failover when full.
 *
 * HOW TO DEPLOY:
 * 1. Go to https://script.google.com while signed into a Gmail account.
 * 2. Click "New Project", delete any code, and paste this entire file.
 * 3. Click "Deploy" -> "New deployment" -> Select type: "Web app".
 * 4. Description: "Cloud Vault Node"
 * 5. Execute as: "Me (your-email@gmail.com)"
 * 6. Who has access: "Anyone"
 * 7. Click "Deploy", authorize permissions, and copy the Web App URL (/exec).
 * 8. Paste that URL into your Gallery Admin Panel -> "Add Gmail Node".
 * ============================================================================
 */

const VAULT_FOLDER_NAME = "CloudVault_Original_Media";

function getOrCreateVaultFolder() {
  const folders = DriveApp.getFoldersByName(VAULT_FOLDER_NAME);
  if (folders.hasNext()) {
    return folders.next();
  }
  const folder = DriveApp.createFolder(VAULT_FOLDER_NAME);
  return folder;
}

function getStorageStats() {
  const limit = DriveApp.getStorageLimit();
  const used = DriveApp.getStorageUsed();
  const free = Math.max(0, limit - used);
  let email = "";
  try {
    email = Session.getActiveUser().getEmail() || "";
  } catch (e) {
    email = "";
  }
  return {
    storageLimit: limit,
    storageUsed: used,
    storageFree: free,
    email: email
  };
}

function jsonResponse(payload) {
  return ContentService
    .createTextOutput(JSON.stringify(payload))
    .setMimeType(ContentService.MimeType.JSON);
}

/**
 * GET endpoint: Health check & live storage quota sync
 */
function doGet(e) {
  try {
    const stats = getStorageStats();
    return jsonResponse({
      status: "ok",
      nodeReady: true,
      storageLimit: stats.storageLimit,
      storageUsed: stats.storageUsed,
      storageFree: stats.storageFree,
      email: stats.email,
      timestamp: new Date().toISOString()
    });
  } catch (err) {
    return jsonResponse({
      status: "error",
      message: err.toString()
    });
  }
}

/**
 * POST endpoint: Upload original untouched file OR delete a file by ID
 */
function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return jsonResponse({ status: "error", message: "Empty request body" });
    }

    const data = JSON.parse(e.postData.contents);
    const action = data.action || "upload";

    // DELETE ACTION
    if (action === "delete") {
      const fileId = data.fileId;
      if (!fileId) {
        return jsonResponse({ status: "error", message: "Missing fileId" });
      }
      try {
        const file = DriveApp.getFileById(fileId);
        file.setTrashed(true);
      } catch (delErr) {
        // Ignore if already deleted
      }
      const statsAfterDelete = getStorageStats();
      return jsonResponse({
        status: "ok",
        deleted: true,
        fileId: fileId,
        storageLimit: statsAfterDelete.storageLimit,
        storageUsed: statsAfterDelete.storageUsed,
        storageFree: statsAfterDelete.storageFree
      });
    }

    // UPLOAD ACTION (100% Untouched Original Quality)
    const base64Data = data.base64;
    const fileName = data.fileName || ("photo_" + Date.now() + ".jpg");
    const mimeType = data.mimeType || "image/jpeg";

    if (!base64Data) {
      return jsonResponse({ status: "error", message: "No file data provided" });
    }

    // Check remaining quota before writing (keep 100 MB safety margin)
    const preStats = getStorageStats();
    if (preStats.storageFree < 104857600) {
      return jsonResponse({
        status: "quota_full",
        message: "Storage node has less than 100 MB remaining",
        storageLimit: preStats.storageLimit,
        storageUsed: preStats.storageUsed,
        storageFree: preStats.storageFree
      });
    }

    const bytes = Utilities.base64Decode(base64Data);
    const blob = Utilities.newBlob(bytes, mimeType, fileName);

    const folder = getOrCreateVaultFolder();
    const file = folder.createFile(blob);

    // Make file accessible via direct link for gallery display & original download
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);

    const fileId = file.getId();
    const fileSize = file.getSize();
    const postStats = getStorageStats();

    return jsonResponse({
      status: "ok",
      fileId: fileId,
      fileName: file.getName(),
      fileSize: fileSize,
      mimeType: mimeType,
      storageLimit: postStats.storageLimit,
      storageUsed: postStats.storageUsed,
      storageFree: postStats.storageFree,
      email: postStats.email
    });

  } catch (err) {
    const errMsg = err.toString();
    const isQuota = errMsg.toLowerCase().indexOf("quota") !== -1 ||
                    errMsg.toLowerCase().indexOf("storage") !== -1 ||
                    errMsg.toLowerCase().indexOf("limit") !== -1;
    return jsonResponse({
      status: isQuota ? "quota_full" : "error",
      message: errMsg
    });
  }
}
