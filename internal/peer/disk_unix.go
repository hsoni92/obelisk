//go:build unix

package peer

import "syscall"

// diskStatsMB returns total and available disk space in MiB for path.
func diskStatsMB(path string) (totalMB, freeMB int64) {
	var st syscall.Statfs_t
	if err := syscall.Statfs(path, &st); err != nil {
		return 0, 0
	}
	bsize := int64(st.Bsize)
	if bsize <= 0 {
		return 0, 0
	}
	const mib = 1024 * 1024
	totalMB = (int64(st.Blocks) * bsize) / mib
	freeMB = (int64(st.Bavail) * bsize) / mib
	return totalMB, freeMB
}
