using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace PhotoGlass
{
    // Windows owns the entire outer outline. WebView2 fills this one client rectangle.
    internal sealed partial class MainWindow
    {
        internal const int DesignWidth = 904, DesignHeight = 674;
        readonly bool canCompose = Environment.OSVersion.Version.Build >= 17763 &&
            !SystemInformation.TerminalServerSession && !SystemInformation.HighContrast;

        [DllImport("user32.dll")]
        static extern bool ReleaseCapture();
        [DllImport("user32.dll", EntryPoint = "SendMessageW")]
        static extern IntPtr SendMessage(IntPtr window, int msg, IntPtr wParam, IntPtr lParam);

        protected override CreateParams CreateParams
        {
            get
            {
                var p = base.CreateParams;
                // Retain the Windows size grip and system menu on a borderless form.
                const int sizeBox = 0x40000, minimizeBox = 0x20000, maximizeBox = 0x10000, systemMenu = 0x80000;
                p.Style |= sizeBox | minimizeBox | maximizeBox | systemMenu;
                // The compositor paints the background; an opaque GDI redirection surface would cover it.
                const int noRedirectionBitmap = 0x00200000;
                if (canCompose) p.ExStyle |= noRedirectionBitmap;
                return p;
            }
        }

        internal int Scaled(int value)
        {
            return (int)Math.Round(value * Math.Max(DeviceDpi, 96) / 96.0);
        }

        // Windows already restored our full client area. WinForms may try to add its
        // standard resize frame a second time inside WM_WINDOWPOSCHANGED.
        bool applyingPosition;
        protected override void SetBoundsCore(int x, int y, int width, int height, BoundsSpecified specified)
        {
            if (applyingPosition && WindowState == FormWindowState.Normal && specified == BoundsSpecified.All)
            {
                var requested = new Size(width, height);
                if (requested == base.SizeFromClientSize(ClientSize))
                {
                    width = ClientSize.Width;
                    height = ClientSize.Height;
                }
            }
            base.SetBoundsCore(x, y, width, height, specified);
        }

        protected override void OnLoad(EventArgs e)
        {
            // The handle is on the target monitor now, so DeviceDpi is the correct scale.
            var screen = Screen.FromHandle(Handle).WorkingArea;
            var width = Math.Min(Scaled(DesignWidth), Math.Max(1, screen.Width - Scaled(16)));
            var height = Math.Min(Scaled(DesignHeight), Math.Max(1, screen.Height - Scaled(16)));
            MinimumSize = new Size(Math.Min(Scaled(890), width), Math.Min(Scaled(640), height));
            SetBounds(screen.Left + (screen.Width - width) / 2, screen.Top + (screen.Height - height) / 2, width, height);
            base.OnLoad(e);
        }

        // WebView2 owns its own child HWND. Its six-pixel resize grips forward the real
        // non-client drag to Windows, preserving system snapping and keyboard behaviour.
        internal static int ResizeHit(string edge)
        {
            switch (edge)
            {
                case "w": return 10;
                case "e": return 11;
                case "n": return 12;
                case "nw": return 13;
                case "ne": return 14;
                case "s": return 15;
                case "sw": return 16;
                case "se": return 17;
                default: return 0;
            }
        }

        void BeginEdgeResize(string edge)
        {
            int hit = ResizeHit(edge);
            if (hit == 0 || WindowState != FormWindowState.Normal ||
                (MouseButtons & MouseButtons.Left) == 0) return;
            var point = Cursor.Position;
            ReleaseCapture();
            const int wmNcLeftButtonDown = 0x00A1;
            SendMessage(Handle, wmNcLeftButtonDown, new IntPtr(hit),
                new IntPtr((point.X & 0xffff) | (point.Y << 16)));
        }
    }
}
