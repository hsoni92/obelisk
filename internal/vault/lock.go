package vault

import (
	"path/filepath"
	"sync"
)

var configLocks sync.Map

func configLock(configPath string) *sync.Mutex {
	key := filepath.Clean(configPath)
	v, _ := configLocks.LoadOrStore(key, &sync.Mutex{})
	return v.(*sync.Mutex)
}
