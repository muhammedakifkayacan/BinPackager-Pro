/**
 * Minimal, clean CSInterface implementation for Adobe CEP 9–12+ (Premiere Pro 2020–2027+).
 */
function CSInterface() {}

CSInterface.prototype.evalScript = function (script, callback) {
  if (typeof __adobe_cep__ !== "undefined" && __adobe_cep__.evalScript) {
    __adobe_cep__.evalScript(script, callback || function () {});
  } else {
    if (callback) {
      callback(JSON.stringify({ ok: false, error: "Premiere Pro CEP ortamı algılanamadı." }));
    }
  }
};

CSInterface.prototype.getHostEnvironment = function () {
  if (typeof __adobe_cep__ !== "undefined" && __adobe_cep__.getHostEnvironment) {
    try {
      return JSON.parse(__adobe_cep__.getHostEnvironment());
    } catch (e) {
      return null;
    }
  }
  return null;
};

CSInterface.prototype.getSystemPath = function (pathType) {
  if (typeof __adobe_cep__ !== "undefined" && __adobe_cep__.getSystemPath) {
    return __adobe_cep__.getSystemPath(pathType);
  }
  return "";
};

CSInterface.prototype.openURLInDefaultBrowser = function (url) {
  if (typeof cep !== "undefined" && cep.util && cep.util.openURLInDefaultBrowser) {
    return cep.util.openURLInDefaultBrowser(url);
  }
  return -1;
};

CSInterface.SystemPath = {
  USER_DATA: "userData",
  COMMON_FILES: "commonFiles",
  MY_DOCUMENTS: "myDocuments",
  APPLICATION: "application",
  EXTENSION: "extension",
  HOST_APPLICATION: "hostApplication"
};
