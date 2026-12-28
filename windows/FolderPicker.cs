using System;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace PhotoGlass
{
    // The modern shell dialog supports a path pasted into the address bar.
    internal static class FolderPicker
    {
        internal static string Pick(IWin32Window owner)
        {
            try
            {
                return PickModern(owner.Handle);
            }
            catch (COMException)
            {
                using (var picker = new FolderBrowserDialog())
                {
                    picker.Description = "Где создать папку с готовыми фото?";
                    return picker.ShowDialog(owner) == DialogResult.OK ? picker.SelectedPath : null;
                }
            }
        }

        static string PickModern(IntPtr owner)
        {
            var dialog = (IFileDialog)new FileOpenDialog();
            IShellItem result = null;
            try
            {
                const uint folder = 0x20, fileSystem = 0x40, existingPath = 0x800;
                const uint noRecent = 0x02000000, noChangeDir = 8;
                dialog.SetOptions(folder | fileSystem | existingPath | noRecent | noChangeDir);
                dialog.SetTitle("Где создать папку с готовыми фото?");
                dialog.SetOkButtonLabel("Выбрать папку");
                int hr = dialog.Show(owner);
                if (hr == unchecked((int)0x800704C7)) return null;
                Marshal.ThrowExceptionForHR(hr);
                dialog.GetResult(out result);
                string path;
                result.GetDisplayName(0x80058000, out path);
                return path;
            }
            finally
            {
                if (result != null) Marshal.FinalReleaseComObject(result);
                Marshal.FinalReleaseComObject(dialog);
            }
        }

        [ComImport, Guid("DC1C5A9C-E88A-4DDE-A5A1-60F82A20AEF7")]
        class FileOpenDialog { }

        [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        [Guid("42F85136-DB7E-439C-85F1-E4075D135FC8")]
        interface IFileDialog
        {
            [PreserveSig] int Show(IntPtr owner);
            void SetFileTypes(uint count, IntPtr items);
            void SetFileTypeIndex(uint index);
            void GetFileTypeIndex(out uint index);
            void Advise(IntPtr events, out uint cookie);
            void Unadvise(uint cookie);
            void SetOptions(uint flags);
            void GetOptions(out uint flags);
            void SetDefaultFolder(IShellItem item);
            void SetFolder(IShellItem item);
            void GetFolder(out IShellItem item);
            void GetCurrentSelection(out IShellItem item);
            void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string name);
            void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string name);
            void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string title);
            void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string label);
            void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string label);
            void GetResult(out IShellItem item);
        }

        [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        [Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE")]
        interface IShellItem
        {
            void BindToHandler(IntPtr pbc, ref Guid bhid, ref Guid riid, out IntPtr ptr);
            void GetParent(out IShellItem parent);
            void GetDisplayName(uint type, [MarshalAs(UnmanagedType.LPWStr)] out string name);
        }
    }
}
