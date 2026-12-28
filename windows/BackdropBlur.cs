using System;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.WindowsRuntime;
using Windows.Graphics.Effects;

namespace PhotoGlass
{
    // Direct2D's native Gaussian blur. This is the small WinRT effect description
    // consumed by Compositor.CreateEffectFactory, not a CPU image filter.
    [ComVisible(true), ClassInterface(ClassInterfaceType.None)]
    public sealed class BackdropBlur : IGraphicsEffect, IGraphicsEffectSource, IGraphicsEffectD2D1Interop
    {
        readonly IGraphicsEffectSource input;
        readonly float deviation;
        public string Name { get; set; }

        internal BackdropBlur(IGraphicsEffectSource input, float deviation)
        {
            Name = "Frost";
            this.input = input;
            this.deviation = deviation;
        }

        public void GetEffectId(out Guid id)
        {
            id = new Guid("1FEB6D69-2FE6-4AC9-8C58-1D7F93E7A6A5"); // CLSID_D2D1GaussianBlur
        }
        public void GetSourceCount(out uint count) { count = 1; }
        public void GetSource(uint index, out IGraphicsEffectSource source)
        {
            if (index != 0) throw new ArgumentOutOfRangeException("index");
            source = input;
        }
        public void GetPropertyCount(out uint count) { count = 3; }
        public void GetNamedPropertyMapping(string name, out uint index, out uint mapping)
        {
            switch (name)
            {
                case "StandardDeviation": index = 0; break;
                case "Optimization": index = 1; break;
                case "BorderMode": index = 2; break;
                default: throw new ArgumentException("Unknown blur property", "name");
            }
            mapping = 1; // GRAPHICS_EFFECT_PROPERTY_MAPPING_DIRECT
        }

        public void GetProperty(uint index, out IntPtr value)
        {
            // Return the ABI IPropertyValue pointer to the compositor. The .NET projection
            // would otherwise unbox it and discard the WinRT type information.
            var factory = (IPropertyValueStatics)WindowsRuntimeMarshal.GetActivationFactory(
                typeof(Windows.Foundation.PropertyValue));
            switch (index)
            {
                case 0: factory.CreateSingle(deviation, out value); break;
                case 1: factory.CreateUInt32(1, out value); break; // balanced optimization
                case 2: factory.CreateUInt32(1, out value); break; // extend edge samples at the window border
                default: throw new ArgumentOutOfRangeException("index");
            }
        }
    }

    // ABI method order from windows.graphics.effects.interop.h and windows.foundation.h.
    [ComVisible(true), Guid("2FC57384-A068-44D7-A331-30982FCF7177"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IGraphicsEffectD2D1Interop
    {
        void GetEffectId(out Guid id);
        void GetNamedPropertyMapping([MarshalAs(UnmanagedType.LPWStr)] string name, out uint index, out uint mapping);
        void GetPropertyCount(out uint count);
        void GetProperty(uint index, out IntPtr value);
        void GetSource(uint index, [MarshalAs(UnmanagedType.Interface)] out IGraphicsEffectSource source);
        void GetSourceCount(out uint count);
    }

    [ComImport, Guid("629BDBC8-D932-4FF4-96B9-8D96C5C1E858"), InterfaceType(ComInterfaceType.InterfaceIsIInspectable)]
    interface IPropertyValueStatics
    {
        void CreateEmpty(out IntPtr value);
        void CreateUInt8(byte n, out IntPtr value);
        void CreateInt16(short n, out IntPtr value);
        void CreateUInt16(ushort n, out IntPtr value);
        void CreateInt32(int n, out IntPtr value);
        void CreateUInt32(uint n, out IntPtr value);
        void CreateInt64(long n, out IntPtr value);
        void CreateUInt64(ulong n, out IntPtr value);
        void CreateSingle(float n, out IntPtr value);
    }
}
