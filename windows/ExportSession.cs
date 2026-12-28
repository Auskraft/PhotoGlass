using System;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Windows.Forms;

namespace PhotoGlass
{
    // The web UI may supply a base name, never a destination path. Only the native
    // picker grants an export destination. A cancelled write cannot replace a photo.
    internal sealed class ExportSession : IDisposable
    {
        [DllImport("kernel32.dll", EntryPoint = "CreateDirectoryW", CharSet = CharSet.Unicode,
            SetLastError = true, ExactSpelling = true)]
        static extern bool CreateDirectory(string path, IntPtr attributes);

        static readonly Regex Device = new Regex(
            @"^(CON|PRN|AUX|NUL|COM[0-9¹²³]|LPT[0-9¹²³]) *(\.|$)",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

        readonly string singleTarget;
        readonly string parent;
        readonly string extension;
        readonly int expected;
        string temporary;
        string target;
        long expectedBytes;
        FileStream stream;

        public string OutputDirectory { get; private set; }
        public int Saved { get; private set; }
        public string LastName { get; private set; }
        public long Bytes { get; private set; }
        public bool IsComplete { get { return Saved == expected && stream == null; } }

        internal ExportSession(string directory, string single, string ext, int count)
        {
            if (count < 1 || (single != null && count != 1) || !ValidExtension(ext))
                throw new ArgumentException("Неверные параметры экспорта.");
            extension = ext;
            expected = count;
            parent = directory;
            singleTarget = single;
            if (single != null) OutputDirectory = directory;
        }

        static bool ValidExtension(string ext)
        {
            return ext == "jpg" || ext == "png" || ext == "webp";
        }

        static bool ValidName(string name, string ext)
        {
            return !String.IsNullOrWhiteSpace(name) && name.Length <= 240 &&
                name.IndexOfAny(Path.GetInvalidFileNameChars()) < 0 &&
                name == Path.GetFileName(name) &&
                !Device.IsMatch(name) &&
                name.EndsWith("." + ext, StringComparison.OrdinalIgnoreCase);
        }

        public static ExportSession Choose(IWin32Window owner, string name, string ext, int count)
        {
            if (count < 1 || !ValidExtension(ext) || !ValidName(name, ext))
                throw new ArgumentException("Проверьте формат и имя файла.");
#if HOST_TEST
            return Smoke.Choose(name, ext, count);
#else
            if (count > 1)
            {
                var selected = FolderPicker.Pick(owner);
                return String.IsNullOrWhiteSpace(selected) ? null :
                    new ExportSession(selected, null, ext, count);
            }
            using (var save = new SaveFileDialog())
            {
                save.Title = "Сохранить копию фотографии";
                save.Filter = ext.ToUpperInvariant() + " (*." + ext + ")|*." + ext;
                save.DefaultExt = ext;
                save.FileName = name;
                save.RestoreDirectory = true;
                save.AddExtension = true;
                save.OverwritePrompt = false;
                save.FileOk += delegate(object sender, CancelEventArgs e)
                {
                    if (!ValidName(Path.GetFileName(save.FileName), ext) || File.Exists(save.FileName))
                    {
                        e.Cancel = true;
                        MessageBox.Show(owner, "Выберите свободное имя с расширением ." + ext +
                            ". Существующие файлы редактор не заменяет.", "Сохранить копию",
                            MessageBoxButtons.OK, MessageBoxIcon.Information);
                    }
                };
                if (save.ShowDialog(owner) != DialogResult.OK) return null;
                return new ExportSession(Path.GetDirectoryName(save.FileName), save.FileName, ext, 1);
            }
#endif
        }

        string MakeUniqueDirectory()
        {
            var project = "Madlen Photo " + DateTime.Now.ToString("dd.MM.yyyy");
            for (int index = 1; index < 10000; index++)
            {
                string name = project + (index > 1 ? " (" + index + ")" : "");
                string path = Path.Combine(parent, name);
                if (CreateDirectory(path, IntPtr.Zero)) return path;
                int error = Marshal.GetLastWin32Error();
                if (error != 183 && error != 80) throw new Win32Exception(error);
            }
            throw new IOException("Свободное имя папки не найдено.");
        }

        public void StartFile(string name, long size)
        {
            if (stream != null || Saved >= expected || !ValidName(name, extension) ||
                size < 12 || size > 512L * 1024 * 1024)
                throw new InvalidOperationException("Не удалось начать запись фото.");
            if (OutputDirectory == null) OutputDirectory = MakeUniqueDirectory();
            target = singleTarget ?? Path.Combine(OutputDirectory, name);
            if (File.Exists(target)) throw new IOException("Файл с таким именем уже существует.");
            var part = Path.Combine(OutputDirectory, ".photoglass-" + Guid.NewGuid().ToString("N") + ".tmp");
            stream = new FileStream(part, FileMode.CreateNew, FileAccess.Write, FileShare.None, 65536,
                FileOptions.SequentialScan);
            temporary = part;
            expectedBytes = size;
        }

        public void Append(string encoded)
        {
            if (stream == null || String.IsNullOrEmpty(encoded) || encoded.Length > 1048576)
                throw new InvalidOperationException("Неверный блок данных.");
            var block = Convert.FromBase64String(encoded);
            if (stream.Length + block.Length > expectedBytes)
                throw new InvalidDataException("Неверный размер файла.");
            if (stream.Length == 0)
            {
                bool valid = block.Length >= 12 && (
                    (extension == "jpg" && block[0] == 255 && block[1] == 216 && block[2] == 255) ||
                    (extension == "png" && block[0] == 137 && block[1] == 80 && block[2] == 78 && block[3] == 71) ||
                    (extension == "webp" && block[0] == 82 && block[1] == 73 && block[8] == 87 &&
                     block[9] == 69 && block[10] == 66 && block[11] == 80));
                if (!valid) throw new InvalidDataException("Формат файла не совпадает.");
            }
            stream.Write(block, 0, block.Length);
        }

        public void CommitFile()
        {
            if (stream == null || stream.Length != expectedBytes)
                throw new InvalidDataException("Поступили не все данные.");
            stream.Flush(true);
            stream.Dispose();
            stream = null;
            // A move on the same volume fails safely if the target appeared after the picker.
            File.Move(temporary, target);
            temporary = null;
            LastName = Path.GetFileName(target);
            Saved++;
            Bytes += expectedBytes;
        }

        public void Dispose()
        {
            if (stream != null)
            {
                try { stream.Dispose(); } catch (IOException) { }
                stream = null;
            }
            if (temporary != null)
            {
                try { File.Delete(temporary); }
                catch (IOException) { }
                catch (UnauthorizedAccessException) { }
                temporary = null;
            }
            if (singleTarget == null && Saved == 0 && OutputDirectory != null)
            {
                // Only remove the newly-created directory if it is still empty.
                try { Directory.Delete(OutputDirectory, false); }
                catch (IOException) { }
                catch (UnauthorizedAccessException) { }
            }
        }
    }
}
