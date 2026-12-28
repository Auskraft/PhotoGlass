using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace PhotoGlass
{
    internal sealed partial class MainWindow : Form
    {
        const string Origin = "https://photoglass.invalid/";
        readonly WebView2 view = new WebView2();
        readonly JavaScriptSerializer json = new JavaScriptSerializer();
        readonly Label splash = new Label();
        CoreWebView2 core;
        ExportSession session;
        bool closing;
        bool busy;
        bool ready;
        bool failed;
        string lastFolder;
        bool useGlass;
        bool darkTheme;

        [StructLayout(LayoutKind.Sequential)]
        struct Margins { public int Left, Right, Top, Bottom; }

        [DllImport("dwmapi.dll")]
        static extern int DwmExtendFrameIntoClientArea(IntPtr hwnd, ref Margins margins);

        [DllImport("dwmapi.dll")]
        static extern int DwmSetWindowAttribute(IntPtr hwnd, int attribute, ref int value, int size);

        // Let the compositor draw the material. Never capture the desktop or change Windows settings.
        void ApplyBackdrop()
        {
            const int immersiveDarkMode = 20, systemBackdropType = 38;
            int dark = darkTheme ? 1 : 0;
            var solid = darkTheme ? Color.FromArgb(20, 27, 43) : Color.FromArgb(230, 236, 244);
            useGlass = false;
            if (Environment.OSVersion.Version.Build >= 22621)
            {
                DwmSetWindowAttribute(Handle, immersiveDarkMode, ref dark, sizeof(int));
                int noBorder = -2; // DWMWA_COLOR_NONE. The glass edge is drawn in the WebView.
                DwmSetWindowAttribute(Handle, 34, ref noBorder, sizeof(int));
                int material = SystemInformation.HighContrast ? 1 : 3; // None or Desktop Acrylic
                bool applied = DwmSetWindowAttribute(Handle, systemBackdropType, ref material, sizeof(int)) == 0;
                int edge = applied && material == 3 ? -1 : 0;
                var margins = new Margins { Left = edge, Right = edge, Top = edge, Bottom = edge };
                useGlass = DwmExtendFrameIntoClientArea(Handle, ref margins) == 0 && edge == -1;
            }
            BackColor = useGlass ? Color.Black : solid;
            view.DefaultBackgroundColor = useGlass ? Color.Transparent : solid;
            Invalidate(true);
            NotifyWindowState();
        }

        internal MainWindow()
        {
            Text = Program.Title;
            Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            AutoScaleMode = AutoScaleMode.Dpi;
            StartPosition = FormStartPosition.Manual;
            FormBorderStyle = FormBorderStyle.None;
            BackColor = Color.FromArgb(230, 236, 244);
            var screen = Screen.FromPoint(Cursor.Position).WorkingArea;
            // Start on the monitor under the pointer. Final sizing happens once DPI is known.
            int width = Math.Min(DesignWidth, screen.Width);
            int height = Math.Min(DesignHeight, screen.Height);
            SetBounds(screen.Left + (screen.Width - width) / 2, screen.Top + (screen.Height - height) / 2, width, height);
            splash.Dock = DockStyle.Fill;
            splash.BackColor = BackColor;
            splash.Text = "Madlen Photo";
            splash.TextAlign = ContentAlignment.MiddleCenter;
            splash.ForeColor = Color.FromArgb(109, 28, 81);
            splash.Font = new Font("Segoe UI", 21, FontStyle.Bold);
            view.Dock = DockStyle.Fill;
            view.DefaultBackgroundColor = BackColor;
            Controls.Add(view);
            Controls.Add(splash);
            splash.BringToFront();
#if HOST_TEST
            Smoke.Configure(this);
#endif
            Shown += async delegate { await LoadEditor(); };
        }

        async Task LoadEditor()
        {
            try
            {
                ApplyBackdrop();
                string arch = Environment.Is64BitProcess ? "x64" : "x86";
                if (RuntimeInformation.ProcessArchitecture.ToString().Equals("Arm64", StringComparison.OrdinalIgnoreCase))
                    arch = "arm64";
                string runtime = Path.Combine(Application.StartupPath, "runtime", arch);
                CoreWebView2Environment.SetLoaderDllFolderPath(runtime);
                var env = await CoreWebView2Environment.CreateAsync(null,
                    Path.Combine(Program.DataDirectory, "WebView2"));
                if (closing) return;
                await view.EnsureCoreWebView2Async(env);
                if (closing) return;
                core = view.CoreWebView2;
                core.Settings.IsStatusBarEnabled = false;
                core.Settings.AreDevToolsEnabled = false;
                core.Settings.IsZoomControlEnabled = true;
                core.Settings.AreHostObjectsAllowed = false;
                core.Settings.IsWebMessageEnabled = true;
                core.Settings.AreBrowserAcceleratorKeysEnabled = false;
                core.Settings.IsNonClientRegionSupportEnabled = true;
                core.Settings.IsPinchZoomEnabled = false;
                core.Settings.IsSwipeNavigationEnabled = false;

                // One embedded document. No local file server, remote site or arbitrary host object.
                core.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All);
                core.WebResourceRequested += delegate(object sender, CoreWebView2WebResourceRequestedEventArgs args)
                {
                    string uri = args.Request.Uri;
                    if (uri == Origin && args.Request.Method == "GET")
                    {
                        args.Response = env.CreateWebResourceResponse(Program.Resource("PhotoGlass.html"),
                            200, "OK", "Content-Type: text/html; charset=utf-8\r\nCache-Control: no-store");
                    }
                    else if (!uri.StartsWith("blob:" + Origin, StringComparison.Ordinal) &&
                             !uri.StartsWith("data:", StringComparison.OrdinalIgnoreCase))
                        args.Response = env.CreateWebResourceResponse(null, 403, "Offline", "");
                };
                core.NavigationStarting += delegate(object sender, CoreWebView2NavigationStartingEventArgs e)
                {
                    if (e.Uri != Origin || ready) e.Cancel = true;
                };
                core.NewWindowRequested += delegate(object sender, CoreWebView2NewWindowRequestedEventArgs e) { e.Handled = true; };
                core.DownloadStarting += delegate(object sender, CoreWebView2DownloadStartingEventArgs e) { e.Cancel = true; };
                core.PermissionRequested += delegate(object sender, CoreWebView2PermissionRequestedEventArgs e)
                {
                    e.State = CoreWebView2PermissionState.Deny;
                };
                core.WebMessageReceived += Receive;
                core.ProcessFailed += delegate(object sender, CoreWebView2ProcessFailedEventArgs e)
                {
                    if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited ||
                        e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited)
                        Fail(new InvalidOperationException(e.ProcessFailedKind.ToString()));
                };
                core.NavigationCompleted += async delegate(object sender, CoreWebView2NavigationCompletedEventArgs e)
                {
                    if (closing || ready) return;
                    if (!e.IsSuccess) { Fail(new InvalidOperationException(e.WebErrorStatus.ToString())); return; }
                    ready = true;
                    splash.Visible = false;
                    view.Focus();
                    NotifyWindowState();
#if HOST_TEST
                    await Smoke.Run(this, core);
#else
                    await Task.CompletedTask;
#endif
                };
                core.Navigate(Origin);
            }
            catch (Exception e) { Fail(e); }
        }

        void Fail(Exception e)
        {
            if (failed || closing) return;
            failed = true;
            BeginInvoke(new Action(delegate
            {
                if (closing) return;
                Program.Fallback(e);
                Close();
            }));
        }

        void NotifyWindowState()
        {
            if (ready && !closing && core != null)
                core.PostWebMessageAsJson(json.Serialize(new { type = "window", maximized = WindowState == FormWindowState.Maximized, glass = useGlass }));
        }

        protected override void OnResize(EventArgs e)
        {
            base.OnResize(e);
            if (WindowState != FormWindowState.Minimized)
            {
                ScheduleOutline();
                NotifyWindowState();
            }
        }

        // Keep the system resize frame, taskbar semantics and Snap. The WebView toolbar
        // supplies the draggable caption and forwards the three window commands.
        protected override void WndProc(ref Message m)
        {
            const int ncCalcSize = 0x83, ncHitTest = 0x84, getMinMaxInfo = 0x24;
            if (m.Msg == ncCalcSize)
            {
                m.Result = IntPtr.Zero;
                return;
            }
            if (m.Msg == getMinMaxInfo)
            {
                base.WndProc(ref m);
                var s = Screen.FromHandle(m.HWnd);
                var a = s.WorkingArea;
                Marshal.WriteInt32(m.LParam, 8, a.Width);
                Marshal.WriteInt32(m.LParam, 12, a.Height);
                Marshal.WriteInt32(m.LParam, 16, a.Left - s.Bounds.Left);
                Marshal.WriteInt32(m.LParam, 20, a.Top - s.Bounds.Top);
                return;
            }
            const int windowPosChanged = 0x47;
            if (m.Msg == windowPosChanged)
            {
                bool previous = applyingPosition;
                applyingPosition = true;
                try { base.WndProc(ref m); }
                finally { applyingPosition = previous; }
                return;
            }
            base.WndProc(ref m);
            if ((m.Msg == 0x031E || m.Msg == 0x001A) && ready && !closing)
                BeginInvoke(new Action(delegate { if (!closing) ApplyBackdrop(); }));
            if (m.Msg == ncHitTest && WindowState == FormWindowState.Normal)
            {
                long xy = m.LParam.ToInt64();
                var p = PointToClient(new Point((short)xy, (short)(xy >> 16)));
                int cx = ClientSize.Width, cy = ClientSize.Height;
                bool l = p.X < 8, r = p.X >= cx - 8, t = p.Y < 8, b = p.Y >= cy - 8;
                int hit = l && t ? 13 : r && t ? 14 : l && b ? 16 : r && b ? 17 :
                    l ? 10 : r ? 11 : t ? 12 : b ? 15 : 0;
                if (hit != 0) m.Result = new IntPtr(hit);
            }
        }

        public sealed class Request
        {
            public int id { get; set; }
            public string action { get; set; }
            public bool dark { get; set; }
            public string edge { get; set; }
            public string name { get; set; }
            public string format { get; set; }
            public int count { get; set; }
            public long size { get; set; }
            public string data { get; set; }
        }

        void Receive(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            if (closing || e.Source != Origin || e.WebMessageAsJson.Length > 1100000) return;
            Request message;
            try { message = json.Deserialize<Request>(e.WebMessageAsJson); }
            catch (ArgumentException) { return; }
            if (message == null || message.id < 1) return;
            // Show shell dialogs on a later UI message, outside WebView2's callback stack.
            BeginInvoke(new Action(async delegate { await Dispatch(message); }));
        }

        void Reply(object response)
        {
            if (!closing && core != null) core.PostWebMessageAsJson(json.Serialize(response));
        }

        async Task Dispatch(Request r)
        {
            if (closing) return;
            int id = r.id;
            try
            {
                switch (r.action)
                {
                    case "close": Close(); return;
                    case "minimize": WindowState = FormWindowState.Minimized; Reply(new { id }); return;
                    case "maximize":
                        WindowState = WindowState == FormWindowState.Maximized
                            ? FormWindowState.Normal : FormWindowState.Maximized;
                        Reply(new { id }); return;
                    case "resize":
                        Reply(new { id });
                        BeginEdgeResize(r.edge); return;
                    case "theme":
                        darkTheme = r.dark;
                        ApplyBackdrop();
                        Reply(new { id }); return;
                    case "copyPrompt":
                        string prompt;
                        using (var reader = new StreamReader(Program.Resource("PromtGPT.md"), Encoding.UTF8))
                            prompt = reader.ReadToEnd();
#if HOST_TEST
                        Smoke.CheckPrompt(prompt);
#else
                        Clipboard.SetDataObject(prompt, true, 6, 45);
#endif
                        Reply(new { id }); return;
                    case "reveal":
                        if (lastFolder != null && Directory.Exists(lastFolder))
                            Process.Start(new ProcessStartInfo("explorer.exe", "\"" + lastFolder + "\"")
                                { UseShellExecute = false });
                        else throw new IOException();
                        Reply(new { id }); return;
                }
                if (busy) { Reply(new { id, error = "Дождитесь окончания записи." }); return; }
                busy = true;
                try
                {
                    if (r.action == "choose")
                    {
                        if (session != null) throw new InvalidOperationException();
                        session = ExportSession.Choose(this, r.name, r.format, r.count);
                        Reply(new { id, cancelled = session == null });
                        return;
                    }
                    if (session == null) throw new InvalidOperationException();
                    var output = session;
                    switch (r.action)
                    {
                        case "startFile": await Task.Run(() => output.StartFile(r.name, r.size)); break;
                        case "chunk": await Task.Run(() => output.Append(r.data)); break;
                        case "commitFile": await Task.Run(() => output.CommitFile()); break;
                        case "finish":
                        case "abort":
                            if (r.action == "finish" && !output.IsComplete) throw new InvalidOperationException();
                            if (output.Saved > 0) lastFolder = output.OutputDirectory;
                            session = null;
                            output.Dispose();
                            Reply(new { id, saved = output.Saved, bytes = output.Bytes,
                                directory = output.OutputDirectory, name = output.LastName });
                            return;
                        default: throw new InvalidOperationException();
                    }
                    Reply(new { id });
                }
                finally { busy = false; }
            }
            catch (Exception e)
            {
                if (session != null && !busy)
                {
                    if (session.Saved > 0) lastFolder = session.OutputDirectory;
                    session.Dispose();
                    session = null;
                }
#if HOST_TEST
                Smoke.Log(e.ToString());
#endif
                string error = r.action == "copyPrompt" ? "Не удалось открыть буфер обмена." :
                    e is PathTooLongException ? "Выберите папку с более коротким путём." :
                    "Проверьте доступ к папке и свободное место. Выберите другую папку или имя.";
                Reply(new { id, error });
            }
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            if (!failed && (session != null || busy) && e.CloseReason == CloseReason.UserClosing)
            {
                e.Cancel = true;
                MessageBox.Show(this, "Сначала остановите сохранение или дождитесь его окончания.",
                    Program.Title, MessageBoxButtons.OK, MessageBoxIcon.Information);
                return;
            }
            closing = true;
            if (session != null && !busy) session.Dispose();
            base.OnFormClosing(e);
        }
    }
}
