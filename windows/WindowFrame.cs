using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace PhotoGlass
{
    // The HTML frame and the actual Win32 window share one outline. No opaque host padding.
    internal sealed partial class MainWindow
    {
        internal const int DesignWidth = 904, DesignHeight = 674, CornerRadius = 36;
        int outlineWidth, outlineHeight, outlineRadius;
        bool frameReady;

        [DllImport("gdi32.dll")]
        static extern IntPtr CreateRoundRectRgn(int left, int top, int right, int bottom, int ellipseWidth, int ellipseHeight);
        [DllImport("gdi32.dll")]
        static extern bool DeleteObject(IntPtr obj);
        [DllImport("user32.dll")]
        static extern int SetWindowRgn(IntPtr window, IntPtr region, bool redraw);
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
                p.ClassStyle |= 0x00020000; // CS_DROPSHADOW, subject to the Windows shadow preference.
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
            frameReady = true;
            UpdateWindowOutline();
            base.OnLoad(e);
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            outlineWidth = 0;
            UpdateWindowOutline();
        }

        protected override void OnDpiChanged(DpiChangedEventArgs e)
        {
            base.OnDpiChanged(e);
            UpdateWindowOutline();
        }

        bool outlinePending;
        void ScheduleOutline()
        {
            if (!frameReady || outlinePending || !IsHandleCreated || closing) return;
            outlinePending = true;
            BeginInvoke(new Action(delegate
            {
                outlinePending = false;
                UpdateWindowOutline();
            }));
        }

        void UpdateWindowOutline()
        {
            if (!frameReady || !IsHandleCreated || WindowState == FormWindowState.Minimized || closing) return;
            int width = Width, height = Height;
            int radius = WindowState == FormWindowState.Maximized ? 0 : Scaled(CornerRadius);
            if (width <= 0 || height <= 0 ||
                (width == outlineWidth && height == outlineHeight && radius == outlineRadius)) return;
            IntPtr region = IntPtr.Zero;
            if (radius != 0)
            {
                region = CreateRoundRectRgn(0, 0, width + 1, height + 1, radius * 2, radius * 2);
                if (region == IntPtr.Zero) return;
            }
            // SetWindowRgn can synchronously trigger another size event. Cache the dimensions first.
            outlineWidth = width;
            outlineHeight = height;
            outlineRadius = radius;
            if (SetWindowRgn(Handle, region, true) == 0)
            {
                outlineWidth = 0;
                if (region != IntPtr.Zero) DeleteObject(region);
            }
            // On success Windows takes ownership of the region, including replacement and cleanup.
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
