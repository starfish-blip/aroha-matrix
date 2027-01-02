// =============================================================================
// AROHA TinyLev 40 kHz Dual-Ring Ultrasonic Levitator Frame (Parametric)
// Sized for standard 10 mm 40 kHz ultrasonic capsules (36 top + 36 bottom = 72)
// Matches firmware/tinylev_aroha_serial/tinylev_aroha_serial.ino (40.000 kHz)
// =============================================================================

// Part selector: "assembly" | "bowl" | "pillar" | "jig"
part = "assembly";

// --- Acoustic & Capsule Parameters (mm) ---
frequency_hz      = 40000;
speed_of_sound_ms = 343.0;
focal_radius_mm   = 52.0;   // Distance from capsule front face to (0,0,0) focus
capsule_od_mm     = 10.0;   // Standard 10 mm ultrasonic transducer diameter
socket_clearance  = 0.25;   // FDM radial print tolerance (0.20 - 0.30 mm)
socket_depth_mm   = 6.2;    // Seating depth before rear pin shoulder
rear_bore_id_mm   = 6.8;    // Rear bore for 5 mm spaced pins + bus wires
wall_thickness_mm = 8.2;    // Total radial shell thickness

// --- Concentric Ring Configuration (per hemisphere) ---
ring_counts = [6, 12, 18];          // 36 capsules/bowl -> 72 total
ring_angles = [16.0, 31.0, 46.0];   // Polar angle from Z-axis (deg)
rim_angle   = 53.5;                 // Outer bowl truncation angle (deg)

// --- Mounting & Standoff Pillar Parameters ---
pillar_count      = 3;
mount_radius_mm   = 54.0;
lug_height_mm     = 15.0;   // Local Z height of mounting flange on each bowl
lug_thickness_mm  = 6.5;
m3_bore_mm        = 3.3;    // M3 screw clearance hole
pillar_od_mm      = 10.0;
key_boss_mm       = 5.2;    // Anti-rotation alignment boss diameter
key_clearance_mm  = 0.25;

// --- Print & Render Quality ---
$fn = 72;
eps = 0.06;

// Derived geometry
wavelength_mm    = (speed_of_sound_ms * 1000.0) / frequency_hz;
half_wave_mm     = wavelength_mm / 2.0;
socket_id_mm     = capsule_od_mm + socket_clearance;
outer_radius_mm  = focal_radius_mm + wall_thickness_mm;
rim_z_local      = outer_radius_mm * (1.0 - cos(rim_angle));
pillar_length_mm = 2.0 * (outer_radius_mm - lug_height_mm);
total_height_mm  = 2.0 * outer_radius_mm;

echo(str("AROHA TinyLev | lambda=", wavelength_mm, "mm | node_pitch=", half_wave_mm, "mm"));
echo(str("Socket ID=", socket_id_mm, "mm | Pillar length=", pillar_length_mm, "mm | Total Z=", total_height_mm, "mm"));

// Check inter-socket chord clearances
for (i = [0 : len(ring_counts) - 1]) {
  r_ring = focal_radius_mm * sin(ring_angles[i]);
  chord  = 2.0 * r_ring * sin(180.0 / ring_counts[i]);
  wall_w = chord - socket_id_mm;
  echo(str("Ring ", i + 1, " (N=", ring_counts[i], ", theta=", ring_angles[i], "deg): chord=", chord, "mm, min_wall=", wall_w, "mm"));
}

// Helper: unit vector from focus to socket on bottom bowl
function socket_dir(theta, phi) = [
  sin(theta) * cos(phi),
  sin(theta) * sin(phi),
  -cos(theta)
];

// Single hemisphere bowl (local Z=0 sits flat on 3D printer bed; focus at [0,0,outer_radius_mm])
module hemisphere_bowl(show_capsules = false) {
  difference() {
    union() {
      // Truncated spherical shell with flat bottom print pad
      intersection() {
        translate([0, 0, outer_radius_mm])
          sphere(r = outer_radius_mm, $fn = 96);
        cylinder(h = rim_z_local, r = outer_radius_mm + 2.0, $fn = 96);
      }

      // Flat rear pedestal pad for rock-solid bed adhesion without supports
      cylinder(h = 4.2, r = 23.0, $fn = 72);

      // 3 peripheral M3 mounting lugs with keyed alignment pockets
      for (k = [0 : pillar_count - 1]) {
        ang = k * (360.0 / pillar_count);
        rotate([0, 0, ang]) {
          hull() {
            translate([outer_radius_mm * sin(rim_angle) - 4.0, 0, lug_height_mm - lug_thickness_mm])
              cylinder(h = lug_thickness_mm, r = 7.5);
            translate([mount_radius_mm, 0, lug_height_mm - lug_thickness_mm])
              cylinder(h = lug_thickness_mm, r = 7.5);
          }
          // Gusset rib underneath lug for printability without steep overhang
          hull() {
            translate([mount_radius_mm, 0, lug_height_mm - lug_thickness_mm])
              cylinder(h = 0.5, r = 7.0);
            translate([outer_radius_mm * sin(rim_angle) - 6.0, 0, 5.0])
              cylinder(h = 0.5, r = 4.5);
          }
        }
      }
    }

    // Concave inner acoustic cavity centered at focus [0, 0, outer_radius_mm]
    translate([0, 0, outer_radius_mm])
      sphere(r = focal_radius_mm, $fn = 96);

    // Clear cylinder above the inner rim so top edge is crisp and flat
    translate([0, 0, rim_z_local - eps])
      cylinder(h = outer_radius_mm, r = outer_radius_mm + 5.0, $fn = 96);

    // 36 Transducer sockets (front press-fit bore + rear wire/pin pass-through)
    for (r_idx = [0 : len(ring_counts) - 1]) {
      n_cap = ring_counts[r_idx];
      theta = ring_angles[r_idx];
      // Stagger alternate rings by half-step for maximum wall strength
      phi_offset = (r_idx % 2 == 1) ? (180.0 / n_cap) : 0.0;

      for (c_idx = [0 : n_cap - 1]) {
        phi = phi_offset + c_idx * (360.0 / n_cap);
        d   = socket_dir(theta, phi);
        p_in = [0, 0, outer_radius_mm] + focal_radius_mm * d;

        translate(p_in)
          rotate([0, 0, phi])
            rotate([0, 180.0 - theta, 0]) {
              // Front 10.25 mm transducer press-fit seat
              translate([0, 0, -2.5])
                cylinder(h = socket_depth_mm + 2.5, d = socket_id_mm, $fn = 48);
              // Rear 6.8 mm pin & bus-wire pass-through bore
              translate([0, 0, socket_depth_mm - eps])
                cylinder(h = wall_thickness_mm + 12.0, d = rear_bore_id_mm, $fn = 36);
            }
      }
    }

    // 3 M3 bolt holes + recessed anti-rotation key sockets on lug top faces
    for (k = [0 : pillar_count - 1]) {
      ang = k * (360.0 / pillar_count);
      rotate([0, 0, ang]) {
        translate([mount_radius_mm, 0, lug_height_mm - lug_thickness_mm - eps])
          cylinder(h = lug_thickness_mm + 2 * eps, d = m3_bore_mm, $fn = 32);
        translate([mount_radius_mm, 0, lug_height_mm - 2.0])
          cylinder(h = 2.0 + eps, d = key_boss_mm + key_clearance_mm, $fn = 32);
      }
    }

    // Polarity / Bus (+) alignment notch on Lug 0 outer edge
    translate([mount_radius_mm + 6.5, 0, lug_height_mm - lug_thickness_mm - eps])
      cylinder(h = lug_thickness_mm + 2 * eps, r = 1.6, $fn = 20);
  }

  // Optional ghosted 10 mm capsules for assembly visualization
  if (show_capsules) {
    color([0.78, 0.84, 0.90, 0.72])
    for (r_idx = [0 : len(ring_counts) - 1]) {
      n_cap = ring_counts[r_idx];
      theta = ring_angles[r_idx];
      phi_offset = (r_idx % 2 == 1) ? (180.0 / n_cap) : 0.0;
      for (c_idx = [0 : n_cap - 1]) {
        phi = phi_offset + c_idx * (360.0 / n_cap);
        d   = socket_dir(theta, phi);
        p_in = [0, 0, outer_radius_mm] + focal_radius_mm * d;
        translate(p_in)
          rotate([0, 0, phi])
            rotate([0, 180.0 - theta, 0])
              cylinder(h = 7.0, d = capsule_od_mm, $fn = 36);
      }
    }
  }
}

// Coaxial standoff pillar (print 3 copies; locks top & bottom bowls on Z axis)
module standoff_pillar() {
  difference() {
    union() {
      // Main shaft between lug faces
      cylinder(h = pillar_length_mm, d = pillar_od_mm, $fn = 48);
      // Bottom & top alignment key bosses
      translate([0, 0, -1.8])
        cylinder(h = pillar_length_mm + 3.6, d = key_boss_mm, $fn = 36);
    }
    // Full-length M3 threaded-rod / long-screw pass-through bore
    translate([0, 0, -2.0])
      cylinder(h = pillar_length_mm + 4.0, d = m3_bore_mm, $fn = 32);
  }
}

// Focal-plane calibration & bead-loading jig with lambda/2 (4.29 mm) notches
module focal_calibration_jig() {
  span = mount_radius_mm + 6.0;
  difference() {
    union() {
      // Base rail referencing off Lug 0
      hull() {
        cylinder(h = 2.4, r = 5.5);
        translate([span, 0, 0])
          cylinder(h = 2.4, r = 6.5);
      }
      // Vertical ruler post reaching the acoustic focus height
      translate([0, -1.5, 0])
        cube([3.2, 3.0, outer_radius_mm - lug_height_mm + 3.0 * half_wave_mm]);
    }
    // M3 registration pin hole at mount_radius_mm
    translate([mount_radius_mm, 0, -eps])
      cylinder(h = 2.4 + 2 * eps, d = m3_bore_mm, $fn = 28);

    // Notches along vertical post spaced by lambda/2 = 4.2875 mm around focus
    z_focus_from_lug = outer_radius_mm - lug_height_mm;
    for (n = [-2 : 2]) {
      zn = z_focus_from_lug + n * half_wave_mm;
      translate([2.2, -2.0, zn - 0.35])
        cube([1.5, 4.0, 0.7]);
    }
  }
}

// --- Part Routing ---
if (part == "bowl") {
  hemisphere_bowl(show_capsules = false);
} else if (part == "pillar") {
  standoff_pillar();
} else if (part == "jig") {
  focal_calibration_jig();
} else {
  // Full dual-array assembly centered with acoustic focus at (0, 0, 0)
  translate([0, 0, -outer_radius_mm])
    hemisphere_bowl(show_capsules = true);

  translate([0, 0, outer_radius_mm])
    mirror([0, 0, 1])
      hemisphere_bowl(show_capsules = true);

  color([0.22, 0.72, 0.92, 0.90])
  for (k = [0 : pillar_count - 1]) {
    ang = k * (360.0 / pillar_count);
    rotate([0, 0, ang])
      translate([mount_radius_mm, 0, -pillar_length_mm / 2.0])
        standoff_pillar();
  }

  // Visual focus marker + standing-wave nodal planes at z = 0, +-lambda/2
  %color([0.98, 0.65, 0.20, 0.35]) {
    sphere(r = 1.4, $fn = 24);
    for (n = [-2 : 2]) {
      translate([0, 0, n * half_wave_mm])
        cylinder(h = 0.25, r = 18.0, center = true, $fn = 48);
    }
  }
}