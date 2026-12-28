// Compiled only into the test executable. No test flags or filename overrides in the release.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

namespace PhotoGlass
{
    internal static class Smoke
    {
        internal static readonly string Root = Path.Combine(Application.StartupPath, "checks");
        static readonly string destination = Path.Combine(Root, "Тест фото " + Guid.NewGuid().ToString("N").Substring(0, 8));
        static bool promptOK;
        static bool cancelled;
        static bool ended;
        static bool pickedCancel;
        static Timer timeout;

        [DllImport("user32.dll")]
        static extern int GetWindowRgn(IntPtr hwnd, IntPtr region);
        [DllImport("gdi32.dll")]
        static extern IntPtr CreateRectRgn(int left, int top, int right, int bottom);
        [DllImport("gdi32.dll")]
        static extern bool DeleteObject(IntPtr obj);
        [DllImport("dwmapi.dll")]
        static extern int DwmGetWindowAttribute(IntPtr hwnd, int attribute, out int value, int size);

        static void VerifyOutline(MainWindow w, bool maximized)
        {
            var region = CreateRectRgn(0, 0, 0, 0);
            try
            {
                Require(GetWindowRgn(w.Handle, region) == 0 && w.ClientSize == w.Size,
                    "single system outline without hard clipping " + w.Width + "x" + w.Height);
                if (!maximized && Environment.OSVersion.Version.Build >= 22000)
                {
                    int pref;
                    Require(DwmGetWindowAttribute(w.Handle, 33, out pref, sizeof(int)) == 0 && pref == 2,
                        "system corner preference");
                }
            }
            finally { DeleteObject(region); }
        }

        internal static void Configure(MainWindow w)
        {
            Directory.CreateDirectory(destination);
            File.WriteAllText(Path.Combine(Root, "smoke.log"), "");
            File.Delete(Path.Combine(Root, "passed.txt"));
            w.ShowInTaskbar = false;
            w.Opacity = 0;
            timeout = new Timer { Interval = 75000 };
            timeout.Tick += delegate { Error(new TimeoutException("Window did not finish")); };
            timeout.Start();
            Log("Started " + Environment.Version + " · " + (Environment.Is64BitProcess ? "x64" : "32-bit"));
        }

        internal static void Log(string value)
        {
            Directory.CreateDirectory(Root);
            File.AppendAllText(Path.Combine(Root, "smoke.log"), value + "\r\n", Encoding.UTF8);
        }
        internal static void Error(Exception e)
        {
            if (ended) return;
            ended = true;
            Log("ERROR " + e);
            Environment.ExitCode = 1;
            Application.Exit();
        }
        internal static ExportSession Choose(string name, string ext, int count)
        {
            if (pickedCancel) { pickedCancel = false; cancelled = true; return null; }
            return new ExportSession(destination, count == 1 ? Path.Combine(destination, name) : null, ext, count);
        }

        internal static void CheckPrompt(string value)
        {
            promptOK = value.Contains("1200 × 1600") && value.Contains("3:4") &&
                value.Contains("Самостоятельно определи") && value.Length > 3000;
        }

        static void Require(bool test, string label)
        {
            if (!test) throw new InvalidOperationException(label);
            Log("OK " + label);
        }

        static async Task Wait(CoreWebView2 view, string expr)
        {
            for (int i = 0; i < 180; i++)
            {
                if (await view.ExecuteScriptAsync("Boolean(" + expr + ")") == "true") return;
                await Task.Delay(70);
            }
            string text = await view.ExecuteScriptAsync("document.body.innerText.slice(-900)");
            throw new TimeoutException(expr + " | " + text);
        }
        static async Task Snap(CoreWebView2 view, string name)
        {
            await Task.Delay(230);
            using (var file = File.Create(Path.Combine(Root, name + ".png")))
                await view.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, file);
        }
        static async Task Click(CoreWebView2 view, string id)
        {
            var result = await view.ExecuteScriptAsync(
                "(function(){var b=document.getElementById('" + id +
                "'); if (!b || b.disabled || b.hidden) return false; b.click(); return true;})()");
            if (result != "true") throw new InvalidOperationException("Cannot click " + id);
        }
        static async Task Validate(CoreWebView2 view)
        {
            await Wait(view, "document.querySelector('#summary').getAttribute('aria-busy')==='false' && " +
                "document.getElementById('preview').naturalWidth>0 && !!state.result");
        }

        static async Task LoadExportedFile(CoreWebView2 view, string path)
        {
            // Drive the actual HTML file input in the isolated test WebView.
            var json = new JavaScriptSerializer();
            string document = await view.CallDevToolsProtocolMethodAsync("DOM.getDocument", "{\"depth\":0}");
            var root = (Dictionary<string, object>)json.Deserialize<Dictionary<string, object>>(document)["root"];
            string query = json.Serialize(new { nodeId = root["nodeId"], selector = "#picker" });
            string node = await view.CallDevToolsProtocolMethodAsync("DOM.querySelector", query);
            var field = json.Deserialize<Dictionary<string, object>>(node);
            string payload = json.Serialize(new { nodeId = field["nodeId"], files = new[] { path } });
            await view.CallDevToolsProtocolMethodAsync("DOM.setFileInputFiles", payload);
            await Wait(view, "state.items.length===1 && !current().demo && !state.loading");
            await Validate(view);
        }

        internal static async Task Run(MainWindow w, CoreWebView2 view)
        {
            try
            {
                Log(view.Environment.BrowserVersionString);
                await Wait(view, "window.chrome.webview && !document.getElementById('empty').hidden");
                await Wait(view, "state.quick && state.cfg.catalog && document.getElementById('advanced-modes').hidden && document.getElementById('advanced-settings').hidden");
                await Wait(view, "getComputedStyle(document.getElementById('studio')).borderRadius==='0px'");
                bool liveGlass = await view.ExecuteScriptAsync("document.documentElement.classList.contains('system-glass')") == "true";
                string alpha = await view.ExecuteScriptAsync("getComputedStyle(document.getElementById('studio')).backgroundColor");
                Require(liveGlass == alpha.Contains("rgba("), "native background and web surface agree");
                Log(liveGlass ? "Composition blur active" : "Solid fallback active");
                VerifyOutline(w, false);
                var area = Screen.FromHandle(w.Handle).WorkingArea;
                Require(w.Width == Math.Min(w.Scaled(904), area.Width - w.Scaled(16)) &&
                    w.Height == Math.Min(w.Scaled(674), area.Height - w.Scaled(16)), "compact startup bounds at display DPI");
                await Wait(view, "document.querySelectorAll('.frame-grip').length===8 && document.getElementById('studio').offsetWidth===innerWidth && document.getElementById('studio').offsetHeight===innerHeight");
                await Wait(view, "document.querySelector('#prompt img').naturalWidth>0");
                await Snap(view, "empty");
                await Click(view, "demo");
                await Validate(view);
                Log(await view.ExecuteScriptAsync("JSON.stringify([innerWidth,innerHeight,document.body.scrollHeight])"));
                await Wait(view, "state.result.w===1200 && state.result.h===1600 && state.cfg.dpi===72 && state.cfg.format==='jpg'");
                await Snap(view, "catalog");
                await Click(view, "catalog");
                await Validate(view);
                await Wait(view, "!state.quick && !state.cfg.catalog && !document.getElementById('advanced-settings').hidden && state.result.w===1080");
                Log("OK 1C catalogue at startup and advanced controls after switching off");
                await Snap(view, "editor");
                var normal = w.Bounds;
                var wide = new Size(Math.Min(w.Scaled(1390), area.Width), Math.Min(w.Scaled(906), area.Height));
                w.Size = wide;
                await Wait(view, "Math.abs(innerWidth*devicePixelRatio-" + w.ClientSize.Width + ")<=2");
                await Wait(view, "document.getElementById('save').getBoundingClientRect().bottom<innerHeight");
                VerifyOutline(w, false);
                await Snap(view, "wide");
                w.Size = w.MinimumSize;
                await Wait(view, "Math.abs(innerWidth*devicePixelRatio-" + w.ClientSize.Width + ")<=2");
                VerifyOutline(w, false);
                w.Bounds = normal;
                await Wait(view, "Math.abs(innerWidth*devicePixelRatio-" + w.ClientSize.Width + ")<=2");
                VerifyOutline(w, false);
                await Click(view, "prompt");
                await Wait(view, "document.querySelector('#prompt img').src===document.querySelector('.magic img').src && document.querySelector('.magic img').naturalWidth>0");
                await Snap(view, "prompt");
                await Click(view, "apply");
                await Wait(view, "document.querySelector('#copied.success')");
                Require(promptOK, "native prompt matches the original text, clipboard untouched in test");
                await Click(view, "close");
                await Click(view, "edit");
                await Wait(view, "document.getElementById('crop').open");
                await view.ExecuteScriptAsync("var r=document.getElementById('crop-ratio'); r.value='3:4'; r.dispatchEvent(new Event('change'))");
                await Snap(view, "crop");
                await Click(view, "turn-right");
                await Click(view, "crop-commit");
                await Validate(view);
                await Wait(view, "state.result.w===1024 && state.result.h===768 && current().edit.turn===1 && !state.items[1].edit");
                await Click(view, "undo");
                await Validate(view);
                await Wait(view, "state.result.w===1080 && state.result.h===720 && !current().edit");
                await Click(view, "edit");
                await Wait(view, "document.getElementById('crop').open");
                await Click(view, "turn-left");
                await Click(view, "crop-commit");
                await Validate(view);
                await Wait(view, "state.result.w===720 && state.result.h===1080");
                await Click(view, "undo");
                await Validate(view);
                Log("OK manual crop, both rotations, isolated changes and undo");
                await Click(view, "catalog");
                await Validate(view);
                await Wait(view, "state.result.w===1200 && state.result.h===1600");
                await Click(view, "save");
                pickedCancel = true;
                await Click(view, "apply");
                await Wait(view, "!document.getElementById('sheet').open");
                Require(cancelled && Directory.GetFiles(destination).Length == 0, "cancel before writing");
                await Click(view, "save");
                await Click(view, "apply");
                await Wait(view, "document.getElementById('sheet').dataset.type==='completed'");
                string[] batch = Directory.GetFiles(destination, "*.jpg", SearchOption.AllDirectories);
                Require(batch.Length == 5, "five files in a new folder");
                foreach (var path in batch)
                    using (Image img = Image.FromFile(path))
                        Require(img.Width == 1200 && img.Height == 1600 &&
                            Math.Abs(img.HorizontalResolution - 72f) < 0.1f, Path.GetFileName(path) + " 1200x1600 72 DPI");
                await Snap(view, "saved");
                await Click(view, "apply");
                await Click(view, "catalog");
                while (await view.ExecuteScriptAsync("state.items.length>1") == "true") await Click(view, "remove");
                await Click(view, "dismiss");
                await view.ExecuteScriptAsync("document.querySelector('[data-mode=print]').click()");
                await Validate(view);
                await Click(view, "format");
                await view.ExecuteScriptAsync("document.querySelector('[data-ext=png]').click()");
                await Click(view, "apply");
                await Validate(view);
                await Click(view, "save");
                await Click(view, "apply");
                await Wait(view, "document.getElementById('sheet').dataset.type==='completed'");
                var files = Directory.GetFiles(destination, "*.png");
                Require(files.Length == 1, "single PNG");
                using (Image img = Image.FromFile(files[0]))
                    Require(Math.Abs(img.HorizontalResolution - 300) < 0.1, "PNG 300 DPI");
                await Click(view, "apply");
                await Click(view, "theme");
                await Wait(view, "document.documentElement.dataset.theme==='dark'");
                await Snap(view, "night");
                await LoadExportedFile(view, batch[0]);
                await Wait(view, "current().w===1200 && current().h===1600 && current().format==='jpg'");
                await Click(view, "format");
                await view.ExecuteScriptAsync("document.querySelector('[data-ext=webp]').click()");
                await Click(view, "apply");
                await Validate(view);
                long previewSize = Int64.Parse(await view.ExecuteScriptAsync("state.result.blob.size"));
                await Click(view, "save");
                await Click(view, "apply");
                await Wait(view, "document.getElementById('sheet').dataset.type==='completed'");
                var webp = Directory.GetFiles(destination, "*.webp");
                Require(webp.Length == 1 && new FileInfo(webp[0]).Length == previewSize &&
                    Encoding.ASCII.GetString(File.ReadAllBytes(webp[0]), 8, 4) == "WEBP",
                    "import local file, export WebP with the exact preview size");
                await Click(view, "apply");
                // Exercise both the design size and a manually resized window. A regular
                // WinForms frame can otherwise add a few pixels on every restore.
                for (int pass = 0; pass < 3; pass++)
                {
                    if (pass == 1) w.Size = new Size(Math.Min(area.Width, w.Scaled(1024)), Math.Min(area.Height, w.Scaled(710)));
                    var beforeMaximize = w.Bounds;
                    await Click(view, "maximize");
                    await Wait(view, "document.documentElement.classList.contains('expanded')");
                    Require(w.WindowState == FormWindowState.Maximized, "maximize");
                    Require(w.Bounds == Screen.FromHandle(w.Handle).WorkingArea, "fit the Windows work area");
                    VerifyOutline(w, true);
                    await Click(view, "maximize");
                    await Wait(view, "!document.documentElement.classList.contains('expanded')");
                    Require(w.WindowState == FormWindowState.Normal, "restore");
                    Require(w.Bounds == beforeMaximize, "no size drift on restore");
                    VerifyOutline(w, false);
                    await Click(view, "minimize");
                    await Task.Delay(350);
                    Require(w.WindowState == FormWindowState.Minimized, "minimize");
                    w.WindowState = FormWindowState.Normal;
                    await Task.Delay(120);
                    Require(w.Bounds == beforeMaximize, "no size drift after minimize");
                    VerifyOutline(w, false);
                }
                VerifyDiskGuard();
                File.WriteAllText(Path.Combine(Root, "passed.txt"), destination, Encoding.UTF8);
                ended = true;
                timeout.Stop();
                Environment.ExitCode = 0;
                await view.ExecuteScriptAsync("document.getElementById('quit').click()");
                await Task.Delay(800);
                if (!w.IsDisposed) w.Close();
            }
            catch (Exception error) { Error(error); }
        }

        static void VerifyDiskGuard()
        {
            var existing = Path.Combine(destination, "keep.jpg");
            File.WriteAllText(existing, "preserve");
            bool conflict = false;
            using (var export = new ExportSession(destination, existing, "jpg", 1))
            {
                try { export.StartFile("keep.jpg", 18); }
                catch (IOException) { conflict = true; }
            }
            Require(conflict && File.ReadAllText(existing) == "preserve", "never overwrite an existing file");
            using (var export = new ExportSession(destination, null, "jpg", 3))
            {
                bool refused = false;
                try { export.StartFile(@"..\keep.jpg", 32); }
                catch (InvalidOperationException) { refused = true; }
                Require(refused, "reject path components");
                export.StartFile("unfinished.jpg", 2000);
            }
            Require(Directory.GetFiles(destination, "*.tmp", SearchOption.AllDirectories).Length == 0,
                "no partial files after stop");
        }
    }
}
