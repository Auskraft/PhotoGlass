using System;
using System.Numerics;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using Windows.UI.Composition;
using Windows.UI.Composition.Desktop;

namespace PhotoGlass
{
    // A single GPU surface below the WebView child HWND. Windows supplies and blurs
    // the backdrop in the compositor. No desktop bitmap enters the application.
    internal sealed class GlassLayer : IDisposable
    {
        [ComImport, Guid("29E691FA-4567-4DCA-B319-D0F207EB6807"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface ICompositorDesktopInterop
        {
            void CreateDesktopWindowTarget(IntPtr hwnd, [MarshalAs(UnmanagedType.Bool)] bool topmost, out IntPtr target);
        }

        [StructLayout(LayoutKind.Sequential)]
        struct DispatcherOptions { public int Size, ThreadType, Apartment; }
        [DllImport("CoreMessaging.dll")]
        static extern int CreateDispatcherQueueController(DispatcherOptions options, out IntPtr controller);

        IntPtr controller;
        Compositor compositor;
        DesktopWindowTarget target;
        SpriteVisual visual;
        CompositionEffectFactory factory;
        CompositionEffectBrush blur;
        CompositionBackdropBrush backdrop;
        CompositionColorBrush solid;
        bool disposed;

        internal static GlassLayer Attach(IntPtr hwnd, int dpi)
        {
            var layer = new GlassLayer();
            try
            {
                layer.Initialize(hwnd, dpi);
                return layer;
            }
            catch
            {
                layer.Dispose();
                throw;
            }
        }

        void Initialize(IntPtr hwnd, int dpi)
        {
            if (Windows.System.DispatcherQueue.GetForCurrentThread() == null)
            {
                var options = new DispatcherOptions
                {
                    Size = Marshal.SizeOf(typeof(DispatcherOptions)),
                    ThreadType = 2, // DQTYPE_THREAD_CURRENT
                    Apartment = 2   // DQTAT_COM_STA
                };
                Marshal.ThrowExceptionForHR(CreateDispatcherQueueController(options, out controller));
            }

            compositor = new Compositor();
            IntPtr ptr;
            ((ICompositorDesktopInterop)(object)compositor).CreateDesktopWindowTarget(hwnd, false, out ptr);
            try { target = (DesktopWindowTarget)Marshal.GetObjectForIUnknown(ptr); }
            finally { Marshal.Release(ptr); }

            visual = compositor.CreateSpriteVisual();
            visual.RelativeSizeAdjustment = Vector2.One;
            solid = compositor.CreateColorBrush(Windows.UI.Color.FromArgb(255, 230, 236, 244));
            visual.Brush = solid;
            target.Root = visual;

            var input = new CompositionEffectSourceParameter("Backdrop");
            factory = compositor.CreateEffectFactory(new BackdropBlur(input, Math.Min(52f, 25f * dpi / 96f)));
            backdrop = compositor.CreateBackdropBrush();
            blur = factory.CreateBrush();
            blur.SetSourceParameter("Backdrop", backdrop);
        }

        internal async Task<bool> WaitForEffect()
        {
            // Do not clear the solid surface on unsupported drivers or a failed effect.
            for (int attempt = 0; !disposed && attempt < 40; attempt++)
            {
                if (factory.LoadStatus != CompositionEffectFactoryLoadStatus.Pending)
                    return factory.LoadStatus == CompositionEffectFactoryLoadStatus.Success;
                await Task.Delay(25);
            }
            return false;
        }

        internal void Show(bool enabled)
        {
            if (!disposed) visual.Brush = enabled ? (CompositionBrush)blur : solid;
        }

        public void Dispose()
        {
            if (disposed) return;
            disposed = true;
            // All objects are created and released on the WinForms UI thread.
            foreach (IDisposable item in new IDisposable[] { target, visual, blur, backdrop, factory, solid, compositor })
            {
                if (item == null) continue;
                try { item.Dispose(); }
                catch (COMException) { } // The compositor may have already disconnected.
            }
            if (controller != IntPtr.Zero) Marshal.Release(controller);
            controller = IntPtr.Zero;
        }
    }
}
