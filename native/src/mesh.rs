use crate::pyramid::Pyramid;

const TILE_SIZE: usize = 32;
const TRIANGLE_WORDS: usize = 12;
const EMPTY: u32 = u32::MAX;
const MAX_TRIANGLES: usize = 262_144;
const MAX_CANDIDATES: usize = 48_000_000;
const MAX_TILE_REFERENCES: usize = 4_000_000;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
#[repr(C)]
pub struct MeshCounts {
    pub triangles: u32,
    pub candidates: u32,
    pub covered: u32,
    pub overlaps: u32,
    pub visible: u32,
}

#[derive(Clone, Copy)]
struct Rect {
    left: usize,
    top: usize,
    right: usize,
    bottom: usize,
}

impl Rect {
    fn area(self) -> Option<usize> {
        (self.right - self.left).checked_mul(self.bottom - self.top)
    }

    fn intersect(self, other: Self) -> Self {
        Self {
            left: self.left.max(other.left),
            top: self.top.max(other.top),
            right: self.right.min(other.right),
            bottom: self.bottom.min(other.bottom),
        }
    }
}

#[derive(Clone, Copy)]
struct Edge {
    x: f64,
    y: f64,
    constant: f64,
    allowance: f64,
}

impl Edge {
    fn new(a: [f64; 2], b: [f64; 2], sign: f64, rect: Rect) -> Option<Self> {
        let x = sign * (a[1] - b[1]);
        let y = sign * (b[0] - a[0]);
        let constant = sign * (a[0] * b[1] - b[0] * a[1]);
        // Each shared edge has the same coefficients on both sides, up to sign.
        // Allow for cancellation at a shared vertex as well.
        let allowance = (x.abs() * rect.right as f64 + y.abs() * rect.bottom as f64
            + constant.abs()) * (8.0 * f64::EPSILON);
        [x, y, constant, allowance]
            .iter()
            .all(|value| value.is_finite())
            .then_some(Self { x, y, constant, allowance })
    }

    fn row(self, y: f64) -> f64 {
        self.y * y + self.constant + self.allowance
    }
}

struct Triangle {
    bounds: Rect,
    edges: [Edge; 3],
    origin: [f64; 2],
    dx: [f64; 2],
    dy: [f64; 2],
    footprint: f64,
}

fn bounds_axis(vertices: [[f64; 2]; 3], axis: usize, extent: usize) -> (usize, usize) {
    let a = vertices[0][axis];
    let b = vertices[1][axis];
    let c = vertices[2][axis];
    let pad = a.abs().max(b.abs()).max(c.abs()).max(1.0) * (8.0 * f64::EPSILON);
    let start = (a.min(b).min(c) - pad).ceil() as usize;
    let end = ((a.max(b).max(c) + pad).floor() + 1.0) as usize;
    (start.min(extent), end.min(extent))
}

fn footprint(dx: [f64; 2], dy: [f64; 2]) -> f64 {
    let scale = dx[0].abs().max(dx[1].abs()).max(dy[0].abs()).max(dy[1].abs());
    if scale == 0.0 {
        return 1.0;
    }
    let a = dx[0] / scale;
    let b = dy[0] / scale;
    let c = dx[1] / scale;
    let d = dy[1] / scale;
    // Largest singular value of the inverse affine map, in source pixels per output pixel.
    let singular = ((a + d).hypot(c - b) + (a - d).hypot(c + b)) * 0.5;
    (scale * singular).max(1.0).min(f64::MAX)
}

fn scale_center(coordinate: f64, scale: f64) -> f64 {
    if scale == 1.0 { coordinate } else { (coordinate + 0.5) * scale - 0.5 }
}

impl Triangle {
    fn from_words(words: &[f64], scale: [f64; 2], size: [usize; 2]) -> Option<Self> {
        if words.iter().any(|value| !value.is_finite()) {
            return None;
        }
        let mut dest = [[0.0; 2]; 3];
        let mut src = [[0.0; 2]; 3];
        for (index, item) in words.chunks_exact(4).enumerate() {
            src[index] = [item[0], item[1]];
            dest[index] = [
                scale_center(item[2], scale[0]),
                scale_center(item[3], scale[1]),
            ];
        }
        if dest.iter().flatten().any(|value| !value.is_finite()) {
            return None;
        }

        let (left, right) = bounds_axis(dest, 0, size[0]);
        let (top, bottom) = bounds_axis(dest, 1, size[1]);
        if left >= right || top >= bottom {
            return None;
        }

        let x1 = dest[1][0] - dest[0][0];
        let y1 = dest[1][1] - dest[0][1];
        let x2 = dest[2][0] - dest[0][0];
        let y2 = dest[2][1] - dest[0][1];
        let area = x1 * y2 - y1 * x2;
        if area == 0.0 || !area.is_finite() {
            return None;
        }

        let mut dx = [0.0; 2];
        let mut dy = [0.0; 2];
        let mut origin = [0.0; 2];
        for axis in 0..2 {
            let first = src[1][axis] - src[0][axis];
            let second = src[2][axis] - src[0][axis];
            dx[axis] = (first * y2 - second * y1) / area;
            dy[axis] = (second * x1 - first * x2) / area;
            origin[axis] = src[0][axis] - dx[axis] * dest[0][0] - dy[axis] * dest[0][1];
        }
        if dx.iter().chain(&dy).chain(&origin).any(|value| !value.is_finite()) {
            return None;
        }

        let bounds = Rect { left, top, right, bottom };
        let sign = area.signum();
        let edges = [
            Edge::new(dest[0], dest[1], sign, bounds)?,
            Edge::new(dest[1], dest[2], sign, bounds)?,
            Edge::new(dest[2], dest[0], sign, bounds)?,
        ];
        Some(Self { bounds, edges, origin, dx, dy, footprint: footprint(dx, dy) })
    }

    fn scanline(&self, y: f64) -> ([f64; 3], usize, usize) {
        let rows = self.edges.map(|edge| edge.row(y));
        let mut left = self.bounds.left;
        let mut right = self.bounds.right;
        for (edge, row) in self.edges.iter().zip(rows) {
            if edge.x == 0.0 {
                if row < 0.0 { return (rows, left, left); }
                continue;
            }
            let crossing = -row / edge.x;
            if !crossing.is_finite() { continue; }
            // Round outwards by a column. The edge predicate still decides
            // coverage, including shared edges and rounding-close centres.
            if edge.x > 0.0 {
                left = left.max(crossing.floor() as usize);
            } else {
                right = right.min((crossing.ceil() + 1.0) as usize);
            }
        }
        (rows, left, right)
    }

    fn row_work(&self) -> Option<usize> {
        let rows = self.bounds.bottom - self.bounds.top;
        let tile_columns = (self.bounds.right - 1) / TILE_SIZE - self.bounds.left / TILE_SIZE + 1;
        // The preflight runs once per row. Tiled rasterization can visit
        // the row once for each tile column in the original bounding box.
        rows.checked_mul(tile_columns.checked_add(1)?)
    }

    fn source_row(&self, y: f64) -> [f64; 2] {
        [self.origin[0] + self.dy[0] * y, self.origin[1] + self.dy[1] * y]
    }

    fn source_at(&self, row: [f64; 2], x: f64) -> [f64; 2] {
        [row[0] + self.dx[0] * x, row[1] + self.dx[1] * x]
    }
}

fn filled<T: Copy>(length: usize, item: T) -> Option<Vec<T>> {
    let mut result = Vec::new();
    result.try_reserve_exact(length).ok()?;
    result.resize(length, item);
    Some(result)
}

struct TileIndex {
    columns: usize,
    offsets: Vec<usize>,
    references: Vec<u32>,
}

impl TileIndex {
    fn new(triangles: &[Triangle], size: [usize; 2]) -> Option<Self> {
        let columns = size[0].div_ceil(TILE_SIZE);
        let rows = size[1].div_ceil(TILE_SIZE);
        let tile_count = columns.checked_mul(rows)?;
        let mut offsets = filled(tile_count.checked_add(1)?, 0usize)?;

        for triangle in triangles {
            let Rect { left, top, right, bottom } = triangle.bounds;
            for y in top / TILE_SIZE..=(bottom - 1) / TILE_SIZE {
                for x in left / TILE_SIZE..=(right - 1) / TILE_SIZE {
                    offsets[y * columns + x + 1] += 1;
                }
            }
        }
        for tile in 1..offsets.len() {
            offsets[tile] = offsets[tile].checked_add(offsets[tile - 1])?;
            if offsets[tile] > MAX_TILE_REFERENCES {
                return None;
            }
        }

        let mut references = filled(offsets[tile_count], 0u32)?;
        let mut next = filled(tile_count, 0usize)?;
        next.copy_from_slice(&offsets[..tile_count]);
        for (number, triangle) in triangles.iter().enumerate() {
            let Rect { left, top, right, bottom } = triangle.bounds;
            for y in top / TILE_SIZE..=(bottom - 1) / TILE_SIZE {
                for x in left / TILE_SIZE..=(right - 1) / TILE_SIZE {
                    let tile = y * columns + x;
                    references[next[tile]] = number as u32;
                    next[tile] += 1;
                }
            }
        }
        Some(Self { columns, offsets, references })
    }

    fn bounds(&self, tile: usize, size: [usize; 2]) -> Rect {
        let left = (tile % self.columns) * TILE_SIZE;
        let top = (tile / self.columns) * TILE_SIZE;
        Rect {
            left,
            top,
            right: left.saturating_add(TILE_SIZE).min(size[0]),
            bottom: top.saturating_add(TILE_SIZE).min(size[1]),
        }
    }
}

struct Raster<'a> {
    source: &'a [u8],
    target: &'a mut [u8],
    coverage: Option<&'a mut [u8]>,
    pyramid: &'a Pyramid,
    triangles: &'a [Triangle],
    width: usize,
    counts: MeshCounts,
}

impl Raster<'_> {
    fn triangle(&mut self, number: u32, owner_bounds: Rect, owners: &mut [u32]) {
        let triangle = &self.triangles[number as usize];
        let rect = triangle.bounds.intersect(owner_bounds);
        let owner_stride = owner_bounds.right - owner_bounds.left;

        for y in rect.top..rect.bottom {
            let y_f64 = y as f64;
            let edges = triangle.edges;
            let (rows, left, right) = triangle.scanline(y_f64);
            let start = rect.left.max(left);
            let end = rect.right.min(right);
            if start >= end { continue; }
            let source_row = triangle.source_row(y_f64);
            let pixel_row = y * self.width;
            let owner_row = (y - owner_bounds.top) * owner_stride;
            for x in start..end {
                let x_f64 = x as f64;
                if edges[0].x * x_f64 + rows[0] < 0.0
                    || edges[1].x * x_f64 + rows[1] < 0.0
                    || edges[2].x * x_f64 + rows[2] < 0.0
                {
                    continue;
                }

                let offset = pixel_row + x;
                let owner = &mut owners[owner_row + x - owner_bounds.left];
                let at = offset * 4;
                let point = triangle.source_at(source_row, x_f64);
                let mut same_point = false;
                let visible = self.target[at + 3] != 0;
                if *owner == EMPTY {
                    self.counts.covered += 1;
                    if let Some(mask) = &mut self.coverage {
                        mask[offset] = 1;
                    }
                    *owner = number;
                } else {
                    let previous = &self.triangles[*owner as usize];
                    let earlier = previous.source_at(previous.source_row(y_f64), x_f64);
                    same_point = point == earlier;
                    if (point[0] - earlier[0]).abs() > 1e-7 || (point[1] - earlier[1]).abs() > 1e-7 {
                        self.counts.overlaps += 1;
                    }
                    if visible && (point[1] > earlier[1] || (point[1] == earlier[1] && point[0] > earlier[0])) {
                        continue;
                    }
                }

                let rgba = self.pyramid.sample(self.source, point[0], point[1], triangle.footprint);
                if rgba[3] == 0 || (visible && same_point && rgba.as_slice() >= &self.target[at..at + 4]) {
                    continue;
                }
                if !visible {
                    self.counts.visible += 1;
                }
                self.target[at..at + 4].copy_from_slice(&rgba);
                *owner = number;
            }
        }
    }
}

fn rgba_size(size: [usize; 2]) -> Option<usize> {
    if size[0] == 0 || size[1] == 0 {
        return None;
    }
    size[0].checked_mul(size[1])?.checked_mul(4)
}

// The flat triangle stream records source and destination pixel centers in the full source-sized
// frame. The optional coverage mask records geometry even where the source is transparent.
pub fn render(
    source: &[u8],
    source_size: [usize; 2],
    output_size: [usize; 2],
    target: &mut [u8],
    words: &[f64],
    pyramid: &Pyramid,
    indexing: bool,
    mut coverage: Option<&mut [u8]>,
) -> Option<MeshCounts> {
    if rgba_size(source_size)? != source.len()
        || rgba_size(output_size)? != target.len()
        || !words.len().is_multiple_of(TRIANGLE_WORDS)
        || words.len() / TRIANGLE_WORDS > MAX_TRIANGLES
    {
        return None;
    }
    let pixels = target.len() / 4;
    if pixels > u32::MAX as usize || coverage.as_ref().is_some_and(|mask| mask.len() != pixels) {
        return None;
    }

    let scale = [
        output_size[0] as f64 / source_size[0] as f64,
        output_size[1] as f64 / source_size[1] as f64,
    ];
    let mut triangles = Vec::new();
    triangles.try_reserve_exact(words.len() / TRIANGLE_WORDS).ok()?;
    let mut candidates = 0usize;
    let mut work = 0usize;
    for chunk in words.chunks_exact(TRIANGLE_WORDS) {
        if let Some(triangle) = Triangle::from_words(chunk, scale, output_size) {
            work = work.checked_add(triangle.row_work()?)?;
            if work > MAX_CANDIDATES { return None; }
            for y in triangle.bounds.top..triangle.bounds.bottom {
                let (_, left, right) = triangle.scanline(y as f64);
                let count = right.saturating_sub(left);
                work = work.checked_add(count)?;
                if work > MAX_CANDIDATES { return None; }
                candidates += count;
            }
            triangles.push(triangle);
        }
    }

    let index = if indexing { Some(TileIndex::new(&triangles, output_size)?) } else { None };
    let mut dense_owners = if index.is_none() && !triangles.is_empty() {
        filled(pixels, EMPTY)?
    } else {
        Vec::new()
    };
    target.fill(0);
    if let Some(mask) = &mut coverage {
        mask.fill(0);
    }

    let mut raster = Raster {
        source,
        target,
        coverage,
        pyramid,
        triangles: &triangles,
        width: output_size[0],
        counts: MeshCounts {
            triangles: triangles.len() as u32,
            candidates: candidates as u32,
            ..MeshCounts::default()
        },
    };
    if let Some(index) = index {
        let mut owners = [EMPTY; TILE_SIZE * TILE_SIZE];
        for tile in 0..index.offsets.len() - 1 {
            let start = index.offsets[tile];
            let end = index.offsets[tile + 1];
            if start == end {
                continue;
            }
            let bounds = index.bounds(tile, output_size);
            owners[..bounds.area()?].fill(EMPTY);
            for &triangle in &index.references[start..end] {
                raster.triangle(triangle, bounds, &mut owners);
            }
        }
    } else {
        let bounds = Rect { left: 0, top: 0, right: output_size[0], bottom: output_size[1] };
        for number in 0..triangles.len() {
            raster.triangle(number as u32, bounds, &mut dense_owners);
        }
    }
    Some(raster.counts)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn identity(width: usize, height: usize) -> Vec<f64> {
        let left = -0.5;
        let top = -0.5;
        let right = width as f64 - 0.5;
        let bottom = height as f64 - 0.5;
        // Opposite winding on the two halves, with a shared diagonal.
        let vertices = [
            [left, top], [right, top], [right, bottom],
            [left, top], [left, bottom], [right, bottom],
        ];
        vertices.iter().flat_map(|&[x, y]| [x, y, x, y]).collect()
    }

    #[test]
    fn identity_has_no_cracks_on_triangle_or_tile_boundaries() {
        let size = [35, 35];
        let source: Vec<u8> = (0..size[0] * size[1])
            .flat_map(|pixel| [(pixel % 251) as u8, 80, 120, 197])
            .collect();
        let pyramid = Pyramid::new(&source, size[0], size[1]).unwrap();
        let words = identity(size[0], size[1]);
        let mut reference = vec![0; source.len()];
        let mut indexed = vec![0; source.len()];
        let counts = render(&source, size, size, &mut reference, &words, &pyramid, false, None).unwrap();
        let tile_counts = render(&source, size, size, &mut indexed, &words, &pyramid, true, None).unwrap();
        assert_eq!(reference, source);
        assert_eq!(indexed, reference);
        assert_eq!(tile_counts, counts);
        assert_eq!(counts.covered, 35 * 35);
        assert_eq!(counts.visible, counts.covered);
        assert_eq!(counts.overlaps, 0);
    }

    #[test]
    fn preserves_pixel_edges_when_output_is_smaller() {
        let source = [40, 90, 170, 255].repeat(5 * 3);
        let pyramid = Pyramid::new(&source, 5, 3).unwrap();
        let mut target = [0; 12];
        let mut coverage = [0; 3];
        let counts = render(
            &source, [5, 3], [3, 1], &mut target, &identity(5, 3), &pyramid, true, Some(&mut coverage),
        ).unwrap();
        assert_eq!(target, [40, 90, 170, 255].repeat(3).as_slice());
        assert_eq!(coverage, [1; 3]);
        assert_eq!(counts.covered, 3);
    }

    #[test]
    fn earliest_visible_source_row_then_column_wins_independent_of_triangle_order() {
        let mut source = [0; 36];
        source[0..4].copy_from_slice(&[250, 10, 10, 0]);
        source[4..8].copy_from_slice(&[30, 220, 60, 128]);
        source[8..12].copy_from_slice(&[35, 70, 240, 255]);
        source[12..16].copy_from_slice(&[250, 180, 10, 255]);
        let pyramid = Pyramid::new(&source, 3, 3).unwrap();
        let leaves = [[0.0, 1.0], [0.0, 0.0], [2.0, 0.0], [1.0, 0.0]];
        for reverse in [false, true] {
            let mut words = Vec::new();
            for index in 0..leaves.len() {
                let [x, y] = leaves[if reverse { leaves.len() - 1 - index } else { index }];
                words.extend([x, y, 1.0, 1.0, x + 0.05, y, 1.3, 1.0, x, y + 0.05, 1.0, 1.3]);
            }
            let mut target = [0; 4];
            let counts = render(&source, [3, 3], [1, 1], &mut target, &words, &pyramid, reverse, None).unwrap();
            assert_eq!(target, [30, 220, 60, 128]);
            assert_eq!(counts.covered, 1);
            assert_eq!(counts.visible, 1);
            assert_eq!(counts.overlaps, 3);
        }
    }

    #[test]
    fn coverage_distinguishes_transparent_source_from_missing_geometry() {
        let source = [0; 16];
        let pyramid = Pyramid::new(&source, 2, 2).unwrap();
        let mut target = [255; 16];
        let mut coverage = [255; 4];
        let words = identity(2, 2);
        let counts = render(&source, [2, 2], [2, 2], &mut target, &words[..12], &pyramid, true, Some(&mut coverage)).unwrap();
        assert_eq!(target, [0; 16]);
        assert_eq!(coverage, [1, 1, 0, 1]);
        assert_eq!(counts.covered, 3);
        assert_eq!(counts.visible, 0);
    }

    #[test]
    fn scanline_never_trims_a_center_accepted_by_the_edge_predicate() {
        let shapes = [
            [[0.0, 0.0], [140.0, 140.0], [140.0, 140.0625]],
            [[-32.25, -23.5], [210.25, 185.0], [208.75, 183.75]],
            [[0.5, 63.0], [135.5, 63.0], [60.0, 62.875]],
            [[-20.0, 2.0], [155.0, -0.000_000_000_1], [70.0, 127.0]],
        ];
        for mut vertices in shapes {
            for _ in 0..2 {
                let words: Vec<_> = vertices.iter().flat_map(|&[x, y]| [x, y, x, y]).collect();
                let triangle = Triangle::from_words(&words, [1.0; 2], [128, 128]).unwrap();
                let bounds = triangle.bounds;
                for y in bounds.top..bounds.bottom {
                    let (rows, left, right) = triangle.scanline(y as f64);
                    for x in bounds.left..bounds.right {
                        let accepted = triangle.edges.iter().zip(rows)
                            .all(|(edge, row)| edge.x * x as f64 + row >= 0.0);
                        if accepted { assert!((left..right).contains(&x), "trimmed ({x}, {y})"); }
                    }
                }
                vertices.swap(0, 1);
            }
        }
    }

    #[test]
    fn elongated_triangles_visit_few_centers_and_keep_tiles_equivalent() {
        let size = [128, 128];
        let source = [42, 90, 120, 127].repeat(size[0] * size[1]);
        let pyramid = Pyramid::new(&source, size[0], size[1]).unwrap();
        let words = [0.0, 0.0, 0.0, 0.0, 127.0, 127.0, 127.0, 127.0, 127.0, 127.25, 127.0, 127.25];
        let mut dense = vec![0; source.len()];
        let mut tiled = vec![0; source.len()];
        let counts = render(&source, size, size, &mut dense, &words, &pyramid, false, None).unwrap();
        let tiled_counts = render(&source, size, size, &mut tiled, &words, &pyramid, true, None).unwrap();
        assert_eq!(counts, tiled_counts);
        assert_eq!(dense, tiled);
        assert_eq!(counts.covered, 128);
        assert!(counts.candidates < 500, "{counts:?}");
        for y in 0..size[1] {
            for x in 0..size[0] {
                assert_eq!(tiled[(y * size[0] + x) * 4 + 3], if x == y { 127 } else { 0 });
            }
        }
    }

    #[test]
    fn rejects_excessive_triangle_candidates_for_both_paths() {
        let source = vec![0; 256 * 256 * 4];
        let pyramid = Pyramid::new(&source, 256, 256).unwrap();
        let mut target = vec![17; source.len()];
        let words = identity(256, 256).repeat(800);
        for indexing in [false, true] {
            assert!(render(&source, [256, 256], [256, 256], &mut target, &words, &pyramid, indexing, None).is_none());
        }
        assert!(target.iter().all(|&byte| byte == 17));
    }
}
