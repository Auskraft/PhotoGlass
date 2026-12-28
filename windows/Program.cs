using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("Madlen Photo")]
[assembly: AssemblyProduct("PhotoGlass")]
[assembly: AssemblyCompany("Auskraft")]
[assembly: AssemblyCopyright("© Auskraft")]
[assembly: AssemblyDescription("Подготовка фотографий для сайта, каталога и печати")]

namespace PhotoGlass
{
    internal static class Program
    {
        internal const string Title = "Madlen Photo";

        [STAThread]
        static int Main()
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
            Application.ThreadException += delegate(object sender, ThreadExceptionEventArgs e)
            {
#if HOST_TEST
                Smoke.Error(e.Exception);
#else
                MessageBox.Show("Не удалось завершить действие. Повторите попытку или откройте фото заново.",
                    Title, MessageBoxButtons.OK, MessageBoxIcon.Warning);
#endif
            };
            try
            {
                using (var running = new Mutex(false, @"Local\Auskraft.PhotoGlass.Running"))
                {
                    RunDesktop();
                }
            }
            catch (Exception ex)
            {
                Fallback(ex);
            }
            return Environment.ExitCode;
        }

        [MethodImpl(MethodImplOptions.NoInlining)]
        static void RunDesktop()
        {
            using (var main = new MainWindow()) Application.Run(main);
        }

        internal static string DataDirectory
        {
            get
            {
                var path = Path.Combine(Environment.GetFolderPath(
                    Environment.SpecialFolder.LocalApplicationData), "Auskraft", "PhotoGlass");
#if HOST_TEST
                path = Path.Combine(Smoke.Root, "Profile");
#endif
                Directory.CreateDirectory(path);
                return path;
            }
        }

        internal static Stream Resource(string id)
        {
            return Assembly.GetExecutingAssembly().GetManifestResourceStream(id);
        }

        public static void Fallback(Exception ex)
        {
#if HOST_TEST
            Smoke.Error(ex);
#else
            var answer = MessageBox.Show(
                "Не удалось открыть редактор Windows. Для него нужен Microsoft Edge WebView2." +
                "\n\nОткрыть автономную версию в вашем браузере? Фотографии останутся на компьютере.",
                Title, MessageBoxButtons.YesNo, MessageBoxIcon.Information);
            if (answer != DialogResult.Yes) return;
            try
            {
                var page = Path.Combine(DataDirectory, "PhotoGlass.html");
                using (var data = Resource("PhotoGlass.html"))
                using (var fs = new FileStream(page, FileMode.Create, FileAccess.Write, FileShare.Read))
                    data.CopyTo(fs);
                Process.Start(new ProcessStartInfo(page) { UseShellExecute = true });
            }
            catch
            {
                MessageBox.Show("Откройте PhotoGlass.html из выпуска на github.com/Auskraft/PhotoGlass.",
                    Title, MessageBoxButtons.OK, MessageBoxIcon.Warning);
            }
#endif
        }
    }
}
