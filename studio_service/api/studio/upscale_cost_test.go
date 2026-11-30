package studio

import (
	"testing"

	gallerymodel "github.com/helmstudio/studio_service/api/gallery/model"
)

// SeedVR2's untiled floor is 30 GB; a take past one chunk plans the child's whole-take copies on top; within a chunk the measured figure holds; a take
// with no frame count is planned at its length × fps.
func TestUpscaleCostGrowsPastAChunk(t *testing.T) {
	short, _ := upscaleCost("3b", false, 1280, 736, 124)
	long, _ := upscaleCost("3b", false, 1280, 736, 480)
	if floor, _ := upscaleCost("3b", false, 512, 256, 120); floor != 30 || short != 37.4 || long < short+15 {
		t.Fatal(short, long)
	}
	if f := upscaleTakeOf(gallerymodel.Take{Video: []byte(`{"duration_s": 5, "fps": 24}`)}).Frames; f != 120 {
		t.Fatal("frames from duration × fps:", f)
	}
}
