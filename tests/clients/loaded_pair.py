"""Check symbol providers in the process exercising a native client."""
import ctypes as c
import os
from pathlib import Path
import sys


class DlInfo(c.Structure):
    _fields_ = [("file", c.c_char_p), ("base", c.c_void_p),
                ("symbol", c.c_char_p), ("address", c.c_void_p)]


def check_loaded_pair(library, path, entry):
    host = Path(path).resolve(strict=True)
    runtime = host.with_name("libleanshared" + host.suffix)
    if sys.platform.startswith("linux"):
        mapped = Path("/proc/self/maps").read_bytes().splitlines()
        for file in (host, runtime):
            if not any(line.endswith(b" " + os.fsencode(file)) for line in mapped):
                raise RuntimeError(f"the selected {file.name} was not loaded")

    # Resolve through the host handle only. Opening the runtime separately
    # could conceal a missing dependency.
    dladdr = c.CDLL(None).dladdr
    dladdr.argtypes = [c.c_void_p, c.POINTER(DlInfo)]
    dladdr.restype = c.c_int
    for name, expected in ((entry, host), ("lean_nat_powmod", runtime), ("__gmpz_powm", runtime)):
        info = DlInfo()
        if not dladdr(getattr(library, name), c.byref(info)) or not info.file:
            raise RuntimeError(f"cannot identify the loaded provider of {name}")
        if not os.path.samefile(info.file, expected):
            raise RuntimeError(f"unexpected provider of {name}: {os.fsdecode(info.file)}")
