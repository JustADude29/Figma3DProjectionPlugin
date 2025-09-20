// Show the UI to the user
figma.showUI(__html__, { width: 280, height: 340 });

// Define types for clarity
type Point3D = { x: number; y: number; z: number };
type Matrix4 = [
    [number, number, number, number],
    [number, number, number, number],
    [number, number, number, number],
    [number, number, number, number]
];

// --- MATH HELPERS ---

/**
 * Multiplies a 3D point by a 4x4 matrix.
 * @param point The 3D point {x, y, z}.
 * @param matrix The 4x4 transformation matrix.
 * @returns The transformed 3D point.
 */
function multiplyPointMatrix(point: Point3D, matrix: Matrix4): Point3D {
    const { x, y, z } = point;
    const w = 1; // Homogeneous coordinate

    const resX = x * matrix[0][0] + y * matrix[1][0] + z * matrix[2][0] + w * matrix[3][0];
    const resY = x * matrix[0][1] + y * matrix[1][1] + z * matrix[2][1] + w * matrix[3][1];
    const resZ = x * matrix[0][2] + y * matrix[1][2] + z * matrix[2][2] + w * matrix[3][2];
    const resW = x * matrix[0][3] + y * matrix[1][3] + z * matrix[2][3] + w * matrix[3][3];
    
    // Normalize if w is not 1
    if (resW !== 1 && resW !== 0) {
        return { x: resX / resW, y: resY / resW, z: resZ / resW };
    }
    return { x: resX, y: resY, z: resZ };
}

/**
 * Multiplies two 4x4 matrices.
 * @param a The first matrix.
 * @param b The second matrix.
 * @returns The resulting matrix.
 */
function multiplyMatrices(a: Matrix4, b: Matrix4): Matrix4 {
    const result: Matrix4 = [
        [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]
    ];
    for (let i = 0; i < 4; i++) {
        for (let j = 0; j < 4; j++) {
            for (let k = 0; k < 4; k++) {
                result[i][j] += a[i][k] * b[k][j];
            }
        }
    }
    return result;
}

// --- CORE PLUGIN LOGIC ---

figma.ui.onmessage = async (msg) => {
    if (msg.type === 'create-3d-projection') {
        const selection = figma.currentPage.selection;
        if (selection.length !== 1) {
            figma.notify('Please select a single layer or group.');
            return;
        }

        const originalNode = selection[0];
        const { width, height } = originalNode;
        const depth = msg.depth;

        let sourceVector: VectorNode | null = null
        let createdTempVector = null

        if (originalNode.type === 'VECTOR') {
            sourceVector = originalNode;
        } else if ('fills' in originalNode) {
            const tempClone = originalNode.clone();
            sourceVector = figma.flatten([tempClone]);
            createdTempVector = true;
        }

        if (!sourceVector) {
            figma.notify('Selected layer cannot be converted to a shape.');
            return;
        }

        // Check for valid fills before proceeding
        const fills = sourceVector.fills;
        if (fills === figma.mixed || fills.length === 0) {
            figma.notify('Selected vector must have at least one solid fill.');
            return;
        }
        const originalFill = fills[0];
        if (originalFill.type !== 'SOLID') {
            figma.notify('The first fill of the vector must be a solid color.');
            return;
        }

        // Clone the vector data to avoid modifying the original
        const vectorPaths = JSON.parse(JSON.stringify(sourceVector.vectorPaths));

        // 1. Get 2D points from the vector path data
        // This is a simplified parser for straight-line paths (M, L, Z)
        const pathData = vectorPaths[0].data;
        const commands = pathData.match(/[MmLlHhVvZz][^MmLlHhVvZz]*/g) || [];
        const points2D: { x: number; y: number }[] = [];
        let currentPos = { x: 0, y: 0 };
        
        commands.forEach((commandStr: string) => {
            const command = commandStr[0];
            const args = (commandStr.substring(1).trim().split(/[\s,]+/)).map(parseFloat);
            
            if (command === 'M' || command === 'L') {
                if (isNaN(args[0]) || isNaN(args[1])) return;

                const point = { x: args[0] - width / 2, y: args[1] - height / 2 };
                points2D.push(point);
                currentPos = {x: args[0], y: args[1]};
            } else if (command === 'm' || command === 'l') {
                if (isNaN(args[0]) || isNaN(args[1])) return;
                
                const point = { x: (currentPos.x + args[0]) - width / 2, y: (currentPos.y + args[1]) - height / 2};
                points2D.push(point);
                currentPos = {x: currentPos.x + args[0], y: currentPos.y + args[1]};
            }
        });
        
        if (points2D.length < 3) {
            figma.notify('Path must contain at least 3 points.');
            return;
        }

        // 1a. Normalize winding order to ensure normals point outwards consistently.
        // We want Counter-Clockwise (CCW) winding for front-facing polygons.
        let signedArea = 0;
        for (let i = 0; i < points2D.length; i++) {
            const p1 = points2D[i];
            const p2 = points2D[(i + 1) % points2D.length];
            signedArea += (p1.x * p2.y - p2.x * p1.y);
        }

        if (signedArea < 0) { // If area is negative, the winding is Clockwise (CW)
            points2D.reverse(); // Reverse to make it CCW
        }


        // 2. Create front and back 3D points
        const frontPoints: Point3D[] = points2D.map(p => ({ x: p.x, y: p.y, z: -depth / 2 }));
        const backPoints: Point3D[] = points2D.map(p => ({ x: p.x, y: p.y, z: depth / 2 }));

        // 3. Create rotation matrices
        const angleX = msg.rotateX * (Math.PI / 180);
        const angleY = msg.rotateY * (Math.PI / 180);
        const angleZ = msg.rotateZ * (Math.PI / 180);
        const cosX = Math.cos(angleX), sinX = Math.sin(angleX);
        const cosY = Math.cos(angleY), sinY = Math.sin(angleY);
        const cosZ = Math.cos(angleZ), sinZ = Math.sin(angleZ);

        const rotX: Matrix4 = [
            [1, 0, 0, 0],
            [0, cosX, -sinX, 0],
            [0, sinX, cosX, 0],
            [0, 0, 0, 1]
        ];
        const rotY: Matrix4 = [
            [cosY, 0, sinY, 0],
            [0, 1, 0, 0],
            [-sinY, 0, cosY, 0],
            [0, 0, 0, 1]
        ];
        const rotZ: Matrix4 = [
            [cosZ, -sinZ, 0, 0],
            [sinZ, cosZ, 0, 0],
            [0, 0, 1, 0],
            [0, 0, 0, 1]
        ];

        // Combine rotations (order matters: Z, then Y, then X)
        const rotationMatrix = multiplyMatrices(multiplyMatrices(rotZ, rotY), rotX);

        // 4. Apply rotation to all points
        const rotatedFrontPoints = frontPoints.map(p => multiplyPointMatrix(p, rotationMatrix));
        const rotatedBackPoints = backPoints.map(p => multiplyPointMatrix(p, rotationMatrix));
        
        // 5. Create faces (front, back, and sides)
        const faces = [];
        
        // Front face
        faces.push({ points: rotatedFrontPoints, originalFill: originalFill });
        
        // Back face
        faces.push({ points: rotatedBackPoints.slice().reverse(), originalFill: originalFill });

        // Side faces
        for (let i = 0; i < points2D.length; i++) {
            const nextI = (i + 1) % points2D.length;
            const sideFacePoints = [
                rotatedFrontPoints[i],
                rotatedFrontPoints[nextI],
                rotatedBackPoints[nextI],
                rotatedBackPoints[i]
            ];
            faces.push({ points: sideFacePoints, originalFill: originalFill });
        }
        
        // 6. Get visible faces (and create boolean array for strokes later)
        const visibleFaces = faces.map(face => {
            const p0 = face.points[0];
            const p1 = face.points[1];
            const p2 = face.points[2];

            const v1 = { x: p1.x - p0.x, y: p1.y - p0.y, z: p1.z - p0.z };
            const v2 = { x: p2.x - p0.x, y: p2.y - p0.y, z: p2.z - p0.z };
            const normal = {
                x: v1.y * v2.z - v1.z * v2.y,
                y: v1.z * v2.x - v1.x * v2.z,
                z: v1.x * v2.y - v1.y * v2.x
            };
            
            const avgZ = face.points.reduce((sum, p) => sum + p.z, 0) / face.points.length;

            return { ...face, normal, avgZ, isVisible: true };
        })
        .filter(face => face.isVisible)
        .sort((a, b) => a.avgZ - b.avgZ); // Sort from back to front

        // 7. Create new vector nodes for each visible face
        const newLayers: VectorNode[] = [];
        for (const face of visibleFaces) {
            try {
                const normalMag = Math.sqrt(face.normal.x**2 + face.normal.y**2 + face.normal.z**2);
                if (normalMag < 1e-6) 
                    continue;

                // Round projected points to prevent gaps from floating point inaccuracies
                const projectedPoints = face.points.map(p => ({
                    x: parseFloat(p.x.toFixed(3)),
                    y: parseFloat(p.y.toFixed(3))
                }));
                
                // Build SVG path data from projected points
                const pathData = 'M ' + projectedPoints.map(p => `${p.x} ${p.y}`).join(' L ') + ' Z';
                
                const vector = figma.createVector();
                vector.vectorPaths = [{ windingRule: 'EVENODD', data: pathData }];
                
                // Default light source
                const lightSource = { x: 0.5, y: -0.5, z: -1 };

                // Normalize the light source vector
                const lightMag = Math.sqrt(lightSource.x**2 + lightSource.y**2 + lightSource.z**2);
                const normalizedLight = { x: lightSource.x / lightMag, y: lightSource.y / lightMag, z: lightSource.z / lightMag };
                
                // Normalize the face normal vector
                
                const normalizedNormal = { x: face.normal.x / normalMag, y: face.normal.y / normalMag, z: face.normal.z / normalMag };

                // Calculate dot product for lighting
                const dotProduct = (normalizedNormal.x * normalizedLight.x) + 
                                (normalizedNormal.y * normalizedLight.y) + 
                                (normalizedNormal.z * normalizedLight.z);

                const shading = 0.6 + Math.max(0, -dotProduct) * 0.4;
                
                const fill = JSON.parse(JSON.stringify(face.originalFill));
                if (fill.type === 'SOLID') {
                    const originalColor = fill.color;
                    fill.color = {
                        r: originalColor.r * shading,
                        g: originalColor.g * shading,
                        b: originalColor.b * shading,
                    };
                }
                vector.fills = [fill];
                vector.strokes = [];
                
                newLayers.push(vector);
            } catch (e) {
                console.error("Could not process a face, skipping.", e);
            }
        }
        
        if (newLayers.length > 0) {
            const filledGroup = figma.group(newLayers, figma.currentPage);
            filledGroup.name = "Fills";

            const finalGroupParts: BaseNode[] = [filledGroup];

            // const originalStrokes = originalNode.strokes;
            // if ('length' in originalStrokes && originalStrokes.length > 0) {
            //     const outline = figma.flatten([filledGroup.clone()]);
            //     outline.name = "Outline";
            //     outline.fills = []; // Remove fills from the outline layer
            //     outline.strokes = JSON.parse(JSON.stringify(originalStrokes));
            //     outline.strokeWeight = originalNode.strokeWeight;
            //     finalGroupParts.push(outline);
            // }

            const finalGroup = figma.group(finalGroupParts, figma.currentPage);
            finalGroup.name = `${originalNode.name} 3D`;
            finalGroup.x = originalNode.x + originalNode.width + 50;
            finalGroup.y = originalNode.y;
            filledGroup.deleteDevResourceAsync

            figma.currentPage.selection = [finalGroup];
            figma.viewport.scrollAndZoomIntoView([finalGroup]);
        }

        figma.notify('3D projection created!');
    }
};

