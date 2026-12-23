/* ===== 尾部：启动 + 关闭 IIFE =====
   This MUST stay the last module in src/. The bundle is one IIFE opened in 00-entry.js; only this
   file closes it, and boot() runs here so every other module's top-level state (var initialisers in
   19-library.js etc.) is already evaluated when boot() touches it.

   A module placed after the closing `})();` is evaluated in global scope: `$`, `S`, `api`, `esc`,
   `store` and `toast` are undefined there, so the first call into it throws a ReferenceError. When
   that call happens before boot()'s try/catch (bind() / bindLibrary()), boot() dies and the panel
   stays on "正在加载…" with no visible error. tools/build-app.cjs now refuses such a build. */
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',boot);else boot();
})();
