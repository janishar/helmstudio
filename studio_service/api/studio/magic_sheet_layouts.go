package studio

import (
	"context"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5"

	"github.com/helmstudio/helmgo/network"
	"github.com/helmstudio/helmgo/utility"

	"github.com/helmstudio/studio_service/api/magic"
	"github.com/helmstudio/studio_service/api/studio/dto"
	"github.com/helmstudio/studio_service/common"
)

// Saved sheet layouts (API 1.129, plan 57 follow-up; contracts/README.md "Magic: sheets", Saved layouts): a spec kept
// under a name for its owner's next assets of its kind. Every query names the caller: an admin's RLS sees all rows, but
// these are only ever the caller's own.

const sheetLayoutCols = `id::text, name, kind, spec, made_at`

var errNameTaken = network.NewConflictError("Name taken", nil)

// savedSpec is s snapped and checked for keeping, with its kind: no found boxes, layout_off or scenes (a scene is one
// board's).
func savedSpec(s magic.SheetSpec) (magic.SheetSpec, string, error) {
	kind := layoutKind(s.Layout)
	if kind == "" {
		return s, "", network.NewUnprocessableError("spec: layout must be one of tall, wide, flying, serpent, tiny, prop, place", nil)
	}
	s.Found, s.LayoutOff, s.Detail = nil, false, ""
	for i := range s.Boxes {
		s.Boxes[i].Scene = nil
	}
	if why := magic.NormSpec(&s, kind); why != "" {
		return s, "", network.NewUnprocessableError("spec: "+why, nil)
	}
	return s, kind, nil
}

// nameFree is "" or Name taken: the caller has no other layout of kind named name (any case).
func nameFree(ctx context.Context, tx pgx.Tx, owner, kind, name, except string) error {
	var taken bool
	err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM magic_sheet_layouts WHERE owner_id = $1 AND kind = $2
		AND lower(name) = lower($3) AND id::text <> $4)`, owner, kind, name, except).Scan(&taken)
	if err == nil && taken {
		err = errNameTaken
	}
	return err
}

func readSheetLayout(ctx context.Context, tx pgx.Tx, owner, id string) (dto.MagicSheetLayout, error) {
	if !utility.IsUUID(id) {
		return dto.MagicSheetLayout{}, errNotFound
	}
	return one[dto.MagicSheetLayout](ctx, tx, `SELECT `+sheetLayoutCols+` FROM magic_sheet_layouts
		WHERE owner_id = $1 AND id = $2`, owner, id)
}

func listSheetLayouts(ctx context.Context, tx pgx.Tx, owner string) ([]dto.MagicSheetLayout, error) {
	rows, err := collect[dto.MagicSheetLayout](ctx, tx, `SELECT `+sheetLayoutCols+` FROM magic_sheet_layouts
		WHERE owner_id = $1 ORDER BY kind, lower(name)`, owner)
	return append([]dto.MagicSheetLayout{}, rows...), err
}

// ListMagicSheetLayouts answers GET /magic/sheet-layouts.
func (s *Service) ListMagicSheetLayouts(ctx context.Context, caller common.Caller) (dto.MagicSheetLayoutList, error) {
	var out dto.MagicSheetLayoutList
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		var err error
		out.Layouts, err = listSheetLayouts(ctx, tx, caller.ID)
		return err
	})
	return out, err
}

// CreateMagicSheetLayout is Save as layout (POST /magic/sheet-layouts).
func (s *Service) CreateMagicSheetLayout(ctx context.Context, caller common.Caller, body *dto.MagicSheetLayoutCreate) (dto.MagicSheetLayout, error) {
	spec, kind, err := savedSpec(*body.Spec)
	if err != nil {
		return dto.MagicSheetLayout{}, err
	}
	name := strings.TrimSpace(*body.Name)
	var out dto.MagicSheetLayout
	err = s.tx(ctx, caller, func(tx pgx.Tx) error {
		if err := nameFree(ctx, tx, caller.ID, kind, name, ""); err != nil {
			return err
		}
		id := utility.NewID()
		if _, err := tx.Exec(ctx, `INSERT INTO magic_sheet_layouts (id, owner_id, kind, name, spec) VALUES ($1, $2, $3, $4, $5)`,
			id, caller.ID, kind, name, spec); err != nil {
			return err
		}
		out, err = readSheetLayout(ctx, tx, caller.ID, id)
		return err
	})
	return out, err
}

// PatchMagicSheetLayout renames a saved layout.
func (s *Service) PatchMagicSheetLayout(ctx context.Context, caller common.Caller, id string, body *dto.MagicSheetLayoutPatch) (dto.MagicSheetLayout, error) {
	var out dto.MagicSheetLayout
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		l, err := readSheetLayout(ctx, tx, caller.ID, id)
		if err != nil {
			return err
		}
		name := strings.TrimSpace(*body.Name)
		if err := nameFree(ctx, tx, caller.ID, l.Kind, name, l.ID); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `UPDATE magic_sheet_layouts SET name = $2 WHERE id = $1`, l.ID, name); err != nil {
			return err
		}
		out, err = readSheetLayout(ctx, tx, caller.ID, id)
		return err
	})
	return out, err
}

// DeleteMagicSheetLayout deletes a saved layout; assets whose spec came from it keep their boxes.
func (s *Service) DeleteMagicSheetLayout(ctx context.Context, caller common.Caller, id string) error {
	return s.tx(ctx, caller, func(tx pgx.Tx) error {
		if _, err := readSheetLayout(ctx, tx, caller.ID, id); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, `DELETE FROM magic_sheet_layouts WHERE id = $1`, id)
		return err
	})
}

// savedLayoutSpec is Make views' saved_layout (API 1.129): the caller's layout of the asset's kind by id or name (any
// case) as v's spec; 422 with spec or layout too, or none of that name.
func savedLayoutSpec(ctx context.Context, tx pgx.Tx, owner string, a *magic.Asset, v *dto.MagicViewsCreate) (*dto.MagicViewsCreate, error) {
	if v.SavedLayout == nil {
		return v, nil
	}
	if v.Spec != nil || v.Layout != nil {
		return nil, network.NewUnprocessableError("saved_layout takes no spec or layout", nil)
	}
	if a.Kind == "freeform" {
		return nil, network.NewUnprocessableError("A freeform asset has no sheet.", nil)
	}
	want := strings.TrimSpace(*v.SavedLayout)
	l, err := one[dto.MagicSheetLayout](ctx, tx, `SELECT `+sheetLayoutCols+` FROM magic_sheet_layouts
		WHERE owner_id = $1 AND kind = $2 AND (id::text = $3 OR lower(name) = lower($3))`, owner, a.Kind, want)
	if err == errNotFound {
		return nil, network.NewUnprocessableError(fmt.Sprintf("no saved layout %s for a %s", want, a.Kind), nil)
	}
	if err != nil {
		return nil, err
	}
	c := *v
	c.Spec, c.SavedLayout = &l.Spec, nil
	return &c, nil
}
