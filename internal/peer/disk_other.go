//go:build !unix

package peer

func diskStatsMB(_ string) (totalMB, freeMB int64) {
	return 0, 0
}
